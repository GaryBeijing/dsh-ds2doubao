// DoubaoUi: a small, dependency-free Windows UI Automation helper for the local
// Doubao desktop app. It speaks newline-delimited JSON over stdin/stdout and is
// driven by server/uia.mjs. It intentionally only automates the Doubao window
// owned by the current desktop user; it does not attach to other processes.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

internal static class Program
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    private static readonly Dictionary<int, AutomationElement> Elements = new Dictionary<int, AutomationElement>();
    private static int _nextId = 1;
    private static IntPtr _mainHandle;

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

    [DllImport("user32.dll")]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    private static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool ScreenToClient(IntPtr hWnd, ref POINT point);

    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(POINT point);

    [DllImport("user32.dll")]
    private static extern uint MapVirtualKey(uint code, uint mapType);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeout, out IntPtr result);

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc callback, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder className, int maxCount);

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X; public int Y; }

    [STAThread]
    private static int Main()
    {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            Dictionary<string, object> request = null;
            int requestId = 0;
            try
            {
                request = Json.DeserializeObject(line) as Dictionary<string, object>;
                if (request == null) throw new ArgumentException("Request must be a JSON object");
                object idValue;
                if (request.TryGetValue("id", out idValue) && idValue != null) requestId = Convert.ToInt32(idValue);
                object data = Execute(request);
                WriteResponse(new Dictionary<string, object> { { "id", requestId }, { "ok", true }, { "data", data } });
            }
            catch (Exception ex)
            {
                WriteResponse(new Dictionary<string, object> { { "id", requestId }, { "ok", false }, { "error", ex.GetType().Name + ": " + ex.Message } });
            }
        }
        return 0;
    }

    private static void WriteResponse(Dictionary<string, object> response)
    {
        Console.Out.WriteLine(Json.Serialize(response));
        Console.Out.Flush();
    }

    private static Dictionary<string, object> RequestMap(Dictionary<string, object> request)
    {
        object value;
        if (!request.TryGetValue("args", out value)) return new Dictionary<string, object>();
        return value as Dictionary<string, object> ?? new Dictionary<string, object>();
    }

    private static string StringArg(Dictionary<string, object> args, string key, string fallback = null)
    {
        object value;
        if (args.TryGetValue(key, out value) && value != null) return Convert.ToString(value);
        return fallback;
    }

    private static int IntArg(Dictionary<string, object> args, string key, int fallback = 0)
    {
        object value;
        if (args.TryGetValue(key, out value) && value != null) return Convert.ToInt32(value);
        return fallback;
    }

    private static bool BoolArg(Dictionary<string, object> args, string key, bool fallback = false)
    {
        object value;
        if (args.TryGetValue(key, out value) && value != null) return Convert.ToBoolean(value);
        return fallback;
    }

    private static object Execute(Dictionary<string, object> request)
    {
        Dictionary<string, object> args = RequestMap(request);
        string op = StringArg(request, "op", "");
        switch (op)
        {
            case "snapshot": return Snapshot(args);
            case "document": return DocumentText();
            case "invoke": return Invoke(IntArg(args, "id"));
            case "setValue": return SetValue(IntArg(args, "id"), StringArg(args, "text", ""));
            case "expand": return ExpandCollapse(IntArg(args, "id"), true);
            case "collapse": return ExpandCollapse(IntArg(args, "id"), false);
            case "focus": return Focus(IntArg(args, "id"));
            case "click": return Click(IntArg(args, "id"));
            case "hover": return Hover(IntArg(args, "id"));
            case "bgClick": return BackgroundClick(IntArg(args, "id"));
            case "bgClickAt": return BackgroundClickAt(IntArg(args, "x"), IntArg(args, "y"));
            case "bgRightClick": return BackgroundRightClick(IntArg(args, "id"));
            case "bgHover": return BackgroundHover(IntArg(args, "id"));
            case "bgKeys": return BackgroundKeys(StringArg(args, "combo", ""));
            case "bgBackspaces": return BackgroundBackspaces(IntArg(args, "count", 0));
            case "bgPaste": return BackgroundPaste(StringArg(args, "text", ""), BoolArg(args, "clearFirst", false), IntArg(args, "id", 0));
            case "bgType": return BackgroundType(StringArg(args, "text", ""));
            case "bgWmPaste": return BackgroundWmPaste();
            case "setClipboard": SetClipboardWithRetry(StringArg(args, "text", "")); return new Dictionary<string, object> { { "clipboardSet", true } };
            case "activate": return Activate();
            case "paste": return Paste(IntArg(args, "id"), StringArg(args, "text", ""), BoolArg(args, "clearFirst", false));
            case "keys": return Keys(StringArg(args, "keys", ""));
            case "scroll": return Scroll(IntArg(args, "id"), IntArg(args, "lines", 0));
            case "scrollIntoView": return ScrollIntoViewOp(IntArg(args, "id"));
            case "window": return WindowInfo();
            case "ping": return "pong";
            default: throw new ArgumentException("Unknown op: " + op);
        }
    }

    private static AutomationElement MainRoot()
    {
        Process[] processes = Process.GetProcessesByName("Doubao");
        try
        {
            Process best = null;
            foreach (Process p in processes)
            {
                try
                {
                    if (p.MainWindowHandle != IntPtr.Zero && (best == null || p.MainWindowHandle.ToInt64() == _mainHandle.ToInt64()))
                    {
                        best = p;
                        if (p.MainWindowHandle.ToInt64() == _mainHandle.ToInt64()) break;
                    }
                }
                catch { }
            }
            if (best == null) best = processes.FirstOrDefault(p => p.MainWindowHandle != IntPtr.Zero);
            if (best == null) throw new InvalidOperationException("Doubao main window was not found (is the app running and logged in?)");
            _mainHandle = best.MainWindowHandle;
            return AutomationElement.FromHandle(_mainHandle);
        }
        finally
        {
            foreach (Process p in processes) { try { p.Dispose(); } catch { } }
        }
    }

    private static string TypeName(AutomationElement el)
    {
        return el.Current.ControlType.ProgrammaticName.Replace("ControlType.", "");
    }

    private static List<string> PatternNames(AutomationElement el)
    {
        List<string> names = new List<string>();
        try
        {
            foreach (AutomationPattern p in el.GetSupportedPatterns())
            {
                string name = p.ProgrammaticName ?? "";
                int dot = name.IndexOf('.');
                if (dot >= 0) name = name.Substring(0, dot);
                if (name.EndsWith("PatternIdentifiers")) name = name.Substring(0, name.Length - "PatternIdentifiers".Length);
                if (!name.EndsWith("Pattern")) name += "Pattern";
                names.Add(name);
            }
        }
        catch { }
        names.Sort(StringComparer.Ordinal);
        return names;
    }

    private static string Trim(string value, int max)
    {
        if (value == null) return null;
        if (value.Length <= max) return value;
        return value.Substring(0, max) + "…";
    }

    private static double[] RectArray(System.Windows.Rect r)
    {
        if (r.IsEmpty || double.IsNaN(r.X) || double.IsNaN(r.Y) || double.IsNaN(r.Width) ||
            double.IsNaN(r.Height) || double.IsInfinity(r.X) || double.IsInfinity(r.Y) ||
            double.IsInfinity(r.Width) || double.IsInfinity(r.Height)) return new double[] { 0, 0, 0, 0 };
        return new double[] { r.X, r.Y, r.Width, r.Height };
    }

    private static object Snapshot(Dictionary<string, object> args)
    {
        Elements.Clear();
        _nextId = 1;
        int maxNodes = IntArg(args, "maxNodes", 1800);
        int maxDepth = IntArg(args, "maxDepth", 45);
        bool includeUnnamed = BoolArg(args, "includeUnnamed", false);
        bool rawView = BoolArg(args, "rawView", false);
        AutomationElement root = MainRoot();
        List<Dictionary<string, object>> nodes = new List<Dictionary<string, object>>();
        int visited = 0;
        bool truncated = false;
        Walk(root, 0, "0", maxNodes, maxDepth, nodes, includeUnnamed, rawView, ref visited, ref truncated);
        return new Dictionary<string, object> {
            { "nodes", nodes }, { "count", nodes.Count }, { "visited", visited }, { "truncated", truncated },
            { "handle", _mainHandle.ToInt64() }, { "foreground", GetForegroundWindow().ToInt64() }
        };
    }

    private static void Walk(AutomationElement el, int depth, string path, int maxNodes, int maxDepth,
        List<Dictionary<string, object>> nodes, bool includeUnnamed, bool rawView, ref int visited, ref bool truncated)
    {
        if (el == null) return;
        if (visited >= maxNodes)
        {
            truncated = true;
            return;
        }
        visited++;
        try
        {
            string type = TypeName(el);
            string name = "";
            string aid = "";
            string help = "";
            string value = "";
            bool enabled = false, offscreen = false, focused = false;
            double[] rect = new double[] { 0, 0, 0, 0 };
            try { name = el.Current.Name ?? ""; } catch { }
            try { aid = el.Current.AutomationId ?? ""; } catch { }
            try { help = el.Current.HelpText ?? ""; } catch { }
            try { enabled = el.Current.IsEnabled; offscreen = el.Current.IsOffscreen; focused = el.Current.HasKeyboardFocus; } catch { }
            try { rect = RectArray(el.Current.BoundingRectangle); } catch { }
            List<string> patterns = PatternNames(el);
            bool hasValue = patterns.Contains("Value");
            if (hasValue)
            {
                try
                {
                    object vp;
                    if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vp))
                    {
                        value = ((ValuePattern)vp).Current.Value ?? "";
                    }
                }
                catch { }
            }
            if (string.IsNullOrEmpty(value) && patterns.Contains("TextPattern"))
            {
                try
                {
                    object tp;
                    if (el.TryGetCurrentPattern(TextPattern.Pattern, out tp))
                    {
                        string textValue = ((TextPattern)tp).DocumentRange.GetText(-1) ?? "";
                        if (type == "Edit" || type == "ComboBox" || type == "Document") value = textValue;
                    }
                }
                catch { }
            }
            bool interesting = !string.IsNullOrEmpty(name) || !string.IsNullOrEmpty(aid) ||
                type == "Window" || type == "Document" || type == "Edit" || type == "Button" ||
                type == "Text" || type == "ComboBox" || type == "Hyperlink" || type == "ListItem" ||
                type == "MenuItem" || type == "CheckBox" || type == "RadioButton" || type == "TabItem" ||
                type == "DataItem" || type == "SplitButton" || type == "Group" && patterns.Count > 0;
            if (includeUnnamed || interesting)
            {
                Dictionary<string, object> node = new Dictionary<string, object> {
                    { "type", type }, { "name", type == "Document" ? Trim(name, 1000) : Trim(name, 12000) },
                    { "aid", aid }, { "help", Trim(help, 500) }, { "enabled", enabled }, { "offscreen", offscreen },
                    { "focused", focused }, { "patterns", patterns }, { "rect", rect }, { "depth", depth }, { "path", path }
                };
                if (!string.IsNullOrEmpty(value)) node["value"] = type == "Document" ? Trim(value, 1000) : Trim(value, 12000);
                if (type == "Document") node["nameLength"] = name.Length;
                node["id"] = _nextId;
                Elements[_nextId] = el;
                _nextId++;
                nodes.Add(node);
            }
        }
        catch { return; }
        if (depth >= maxDepth) return;
        TreeWalker walker = rawView ? TreeWalker.RawViewWalker : TreeWalker.ControlViewWalker;
        AutomationElement child = null;
        try { child = walker.GetFirstChild(el); } catch { }
        int childIndex = 0;
        while (child != null)
        {
            if (visited >= maxNodes) { truncated = true; break; }
            Walk(child, depth + 1, path + "." + childIndex, maxNodes, maxDepth, nodes, includeUnnamed, rawView, ref visited, ref truncated);
            childIndex++;
            try { child = walker.GetNextSibling(child); } catch { break; }
        }
    }

    private static object DocumentText()
    {
        AutomationElement root = MainRoot();
        Condition cond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document);
        AutomationElementCollection docs = root.FindAll(TreeScope.Descendants, cond);
        List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
        foreach (AutomationElement doc in docs)
        {
            string name = "";
            string value = "";
            double[] rect = new double[] { 0, 0, 0, 0 };
            try { name = doc.Current.Name ?? ""; } catch { }
            try { rect = RectArray(doc.Current.BoundingRectangle); } catch { }
            try
            {
                object vp;
                if (doc.TryGetCurrentPattern(ValuePattern.Pattern, out vp)) value = ((ValuePattern)vp).Current.Value ?? "";
            }
            catch { }
            result.Add(new Dictionary<string, object> { { "name", name }, { "value", value }, { "rect", rect } });
        }
        return result;
    }

    private static AutomationElement Element(int id)
    {
        AutomationElement el;
        if (!Elements.TryGetValue(id, out el)) throw new ArgumentException("Stale element id " + id + "; take a new snapshot first");
        return el;
    }

    private static object Invoke(int id)
    {
        AutomationElement el = Element(id);
        object pattern;
        if (!el.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) throw new InvalidOperationException("Element has no InvokePattern");
        IntPtr before = GetForegroundWindow();
        ((InvokePattern)pattern).Invoke();
        Thread.Sleep(15);
        IntPtr after = GetForegroundWindow();
        bool restored = false;
        if (before != IntPtr.Zero && after != before) restored = RestoreForeground(before);
        return new Dictionary<string, object> { { "invoked", true }, { "foreground_restored", restored }, { "foreground_before", before.ToInt64() } };
    }

    private static object SetValue(int id, string text)
    {
        AutomationElement el = Element(id);
        object pattern;
        if (!el.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) throw new InvalidOperationException("Element has no ValuePattern");
        IntPtr before = GetForegroundWindow();
        ((ValuePattern)pattern).SetValue(text);
        Thread.Sleep(15);
        if (before != IntPtr.Zero && GetForegroundWindow() != before) RestoreForeground(before);
        return new Dictionary<string, object> { { "set", true } };
    }

    private static bool RestoreForeground(IntPtr target)
    {
        if (target == IntPtr.Zero || !IsWindow(target)) return false;
        IntPtr current = GetForegroundWindow();
        if (current == target) return true;
        bool ok = SetForegroundWindow(target);
        if (ok) { Thread.Sleep(60); if (GetForegroundWindow() == target) return true; }
        uint pid;
        uint currentThread = GetCurrentThreadId();
        uint foregroundThread = GetWindowThreadProcessId(current, out pid);
        uint targetThread = GetWindowThreadProcessId(target, out pid);
        try
        {
            AttachThreadInput(currentThread, foregroundThread, true);
            AttachThreadInput(currentThread, targetThread, true);
            BringWindowToTop(target);
            ok = SetForegroundWindow(target);
            Thread.Sleep(60);
            return ok && GetForegroundWindow() == target;
        }
        finally
        {
            AttachThreadInput(currentThread, targetThread, false);
            AttachThreadInput(currentThread, foregroundThread, false);
        }
    }

    private static object ExpandCollapse(int id, bool expand)
    {
        AutomationElement el = Element(id);
        object pattern;
        if (!el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pattern)) throw new InvalidOperationException("Element has no ExpandCollapsePattern");
        ExpandCollapsePattern ec = (ExpandCollapsePattern)pattern;
        IntPtr before = GetForegroundWindow();
        if (expand) ec.Expand(); else ec.Collapse();
        Thread.Sleep(15);
        if (before != IntPtr.Zero && GetForegroundWindow() != before) RestoreForeground(before);
        return new Dictionary<string, object> { { "expanded", expand } };
    }

    private static object Focus(int id)
    {
        AutomationElement el = Element(id);
        try
        {
            object sip;
            if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sip)) ((ScrollItemPattern)sip).ScrollIntoView();
        }
        catch { }
        el.SetFocus();
        return new Dictionary<string, object> { { "focused", true } };
    }

    private static object Activate()
    {
        MainRoot();
        IntPtr hwnd = _mainHandle;
        try { ShowWindowAsync(hwnd, 9); } catch { }
        bool ok = SetForegroundWindow(hwnd);
        if (!ok)
        {
            uint pid;
            uint targetThread = GetWindowThreadProcessId(hwnd, out pid);
            uint currentThread = GetCurrentThreadId();
            uint foregroundThread = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
            try
            {
                AttachThreadInput(currentThread, foregroundThread, true);
                AttachThreadInput(currentThread, targetThread, true);
                BringWindowToTop(hwnd);
                ok = SetForegroundWindow(hwnd);
            }
            finally
            {
                AttachThreadInput(currentThread, foregroundThread, false);
                AttachThreadInput(currentThread, targetThread, false);
            }
        }
        Thread.Sleep(100);
        return new Dictionary<string, object> { { "foreground", GetForegroundWindow().ToInt64() }, { "handle", _mainHandle.ToInt64() }, { "activated", GetForegroundWindow() == _mainHandle } };
    }

    private static object Click(int id)
    {
        AutomationElement el = Element(id);
        try
        {
            object sip;
            if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sip)) ((ScrollItemPattern)sip).ScrollIntoView();
        }
        catch { }
        Activate();
        try { el.SetFocus(); } catch { }
        System.Windows.Rect r = el.Current.BoundingRectangle;
        if (r.IsEmpty || r.Width <= 0 || r.Height <= 0) throw new InvalidOperationException("Element has no clickable bounds");
        int x = (int)(r.Left + r.Width / 2);
        int y = (int)(r.Top + r.Height / 2);
        SetCursorPos(x, y);
        Thread.Sleep(50);
        mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
        mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
        Thread.Sleep(120);
        return new Dictionary<string, object> { { "clicked", true }, { "x", x }, { "y", y } };
    }

    private static object Hover(int id)
    {
        AutomationElement el = Element(id);
        try
        {
            object sip;
            if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sip)) ((ScrollItemPattern)sip).ScrollIntoView();
        }
        catch { }
        System.Windows.Rect r = el.Current.BoundingRectangle;
        if (r.IsEmpty || r.Width <= 0 || r.Height <= 0) throw new InvalidOperationException("Element has no hoverable bounds");
        int x = (int)(r.Left + r.Width / 2);
        int y = (int)(r.Top + r.Height / 2);
        SetCursorPos(x, y);
        Thread.Sleep(900);
        return new Dictionary<string, object> { { "hovered", true }, { "x", x }, { "y", y } };
    }

    private static IntPtr MouseLParam(int screenX, int screenY)
    {
        MainRoot();
        POINT pt = new POINT { X = screenX, Y = screenY };
        ScreenToClient(_mainHandle, ref pt);
        return (IntPtr)(((pt.Y & 0xFFFF) << 16) | (pt.X & 0xFFFF));
    }

    private static object BackgroundClick(int id)
    {
        AutomationElement el = Element(id);
        System.Windows.Rect r = el.Current.BoundingRectangle;
        if (r.IsEmpty || r.Width <= 0 || r.Height <= 0) throw new InvalidOperationException("Element has no clickable bounds");
        int x = (int)(r.Left + r.Width / 2);
        int y = (int)(r.Top + r.Height / 2);
        MainRoot();
        IntPtr lp = MouseLParam(x, y);
        PostMessage(_mainHandle, 0x0200, IntPtr.Zero, lp);
        Thread.Sleep(50);
        PostMessage(_mainHandle, 0x0201, (IntPtr)1, lp);
        Thread.Sleep(70);
        PostMessage(_mainHandle, 0x0202, IntPtr.Zero, lp);
        Thread.Sleep(350);
        return new Dictionary<string, object> { { "backgroundClicked", true }, { "x", x }, { "y", y } };
    }

    private static object BackgroundClickAt(int screenX, int screenY)
    {
        MainRoot();
        IntPtr lp = MouseLParam(screenX, screenY);
        PostMessage(_mainHandle, 0x0200, IntPtr.Zero, lp);
        Thread.Sleep(50);
        PostMessage(_mainHandle, 0x0201, (IntPtr)1, lp);
        Thread.Sleep(70);
        PostMessage(_mainHandle, 0x0202, IntPtr.Zero, lp);
        Thread.Sleep(450);
        return new Dictionary<string, object> { { "backgroundClickedAt", true }, { "x", screenX }, { "y", screenY } };
    }

    private static object BackgroundRightClick(int id)
    {
        AutomationElement el = Element(id);
        System.Windows.Rect r = el.Current.BoundingRectangle;
        if (r.IsEmpty || r.Width <= 0 || r.Height <= 0) throw new InvalidOperationException("Element has no clickable bounds");
        int x = (int)(r.Left + r.Width / 2);
        int y = (int)(r.Top + r.Height / 2);
        MainRoot();
        IntPtr lp = MouseLParam(x, y);
        PostMessage(_mainHandle, 0x0200, IntPtr.Zero, lp);
        Thread.Sleep(50);
        PostMessage(_mainHandle, 0x0204, (IntPtr)2, lp);
        Thread.Sleep(70);
        PostMessage(_mainHandle, 0x0205, IntPtr.Zero, lp);
        Thread.Sleep(450);
        return new Dictionary<string, object> { { "backgroundRightClicked", true }, { "x", x }, { "y", y } };
    }

    private static object BackgroundHover(int id)
    {
        AutomationElement el = Element(id);
        System.Windows.Rect r = el.Current.BoundingRectangle;
        if (r.IsEmpty || r.Width <= 0 || r.Height <= 0) throw new InvalidOperationException("Element has no hoverable bounds");
        int x = (int)(r.Left + r.Width / 2);
        int y = (int)(r.Top + r.Height / 2);
        IntPtr lp = MouseLParam(x, y);
        PostMessage(_mainHandle, 0x0200, IntPtr.Zero, lp);
        Thread.Sleep(100);
        return new Dictionary<string, object> { { "backgroundHovered", true }, { "x", x }, { "y", y } };
    }

    private static int VirtualKey(string name)
    {
        string key = (name ?? "").Trim().Trim('{', '}').ToUpperInvariant();
        switch (key)
        {
            case "ESC": case "ESCAPE": return 0x1B;
            case "ENTER": case "RETURN": return 0x0D;
            case "TAB": return 0x09;
            case "BACKSPACE": case "BACK": return 0x08;
            case "DELETE": return 0x2E;
            case "SPACE": return 0x20;
            case "LEFT": return 0x25;
            case "UP": return 0x26;
            case "RIGHT": return 0x27;
            case "DOWN": return 0x28;
            case "HOME": return 0x24;
            case "END": return 0x23;
            case "CTRL": case "CONTROL": return 0x11;
            case "SHIFT": return 0x10;
            case "ALT": return 0x12;
            default:
                if (key.Length == 1) return (int)key[0];
                throw new ArgumentException("Unsupported background key: " + name);
        }
    }

    private static IntPtr KeyLParam(int vk, bool up)
    {
        uint scan = MapVirtualKey((uint)vk, 0) & 0xFF;
        uint value = 1u | (scan << 16);
        if (up) value |= 0xC0000000u;
        return unchecked((IntPtr)(int)value);
    }

    private static IntPtr InputTarget()
    {
        MainRoot();
        IntPtr renderer = IntPtr.Zero;
        EnumChildWindows(_mainHandle, delegate(IntPtr h, IntPtr l)
        {
            StringBuilder cls = new StringBuilder(128);
            GetClassName(h, cls, cls.Capacity);
            if (cls.ToString().StartsWith("Chrome_RenderWidgetHostHWND")) { renderer = h; return false; }
            return true;
        }, IntPtr.Zero);
        return renderer != IntPtr.Zero ? renderer : _mainHandle;
    }

    private static void PostKeyDown(int vk)
    {
        IntPtr result;
        SendMessageTimeout(InputTarget(), 0x0100, (IntPtr)vk, KeyLParam(vk, false), 0x0002, 1500, out result);
        Thread.Sleep(18);
    }

    private static void PostKeyUp(int vk)
    {
        IntPtr result;
        SendMessageTimeout(InputTarget(), 0x0101, (IntPtr)vk, KeyLParam(vk, true), 0x0002, 1500, out result);
        Thread.Sleep(18);
    }

    private static object BackgroundKeys(string combo)
    {
        MainRoot();
        string[] pieces = (combo ?? "").Split('+');
        if (pieces.Length == 0) throw new ArgumentException("combo is empty");
        int[] modifiers = new int[pieces.Length - 1];
        for (int i = 0; i < modifiers.Length; i++) modifiers[i] = VirtualKey(pieces[i]);
        int key = VirtualKey(pieces[pieces.Length - 1]);
        foreach (int mod in modifiers) PostKeyDown(mod);
        PostKeyDown(key);
        PostKeyUp(key);
        for (int i = modifiers.Length - 1; i >= 0; i--) PostKeyUp(modifiers[i]);
        Thread.Sleep(180);
        return new Dictionary<string, object> { { "backgroundKeys", combo } };
    }

    private static object BackgroundBackspaces(int count)
    {
        MainRoot();
        count = Math.Max(0, Math.Min(count, 50000));
        for (int i = 0; i < count; i++)
        {
            PostKeyDown(0x08);
            PostKeyUp(0x08);
            if ((i & 0xF) == 15) Thread.Sleep(3);
        }
        Thread.Sleep(300);
        return new Dictionary<string, object> { { "backspaces", count } };
    }

    private static object BackgroundPaste(string text, bool clearFirst, int focusId)
    {
        MainRoot();
        if (focusId > 0)
        {
            try { Element(focusId).SetFocus(); Thread.Sleep(100); } catch { }
        }
        SetClipboardWithRetry(text);
        if (clearFirst) BackgroundKeys("CTRL+A");
        BackgroundKeys("CTRL+V");
        Thread.Sleep(450);
        return new Dictionary<string, object> { { "backgroundPasted", true }, { "length", (text ?? "").Length } };
    }

    private static object BackgroundType(string text)
    {
        MainRoot();
        text = text ?? "";
        int sent = 0;
        foreach (char ch in text)
        {
            if (ch == '\r') continue;
            PostMessage(InputTarget(), 0x0102, (IntPtr)(int)ch, (IntPtr)1);
            sent++;
            Thread.Sleep(12);
        }
        Thread.Sleep(350);
        return new Dictionary<string, object> { { "backgroundTyped", true }, { "length", text.Length }, { "sent", sent } };
    }

    private static object BackgroundWmPaste()
    {
        MainRoot();
        IntPtr result;
        SendMessageTimeout(InputTarget(), 0x0302, IntPtr.Zero, IntPtr.Zero, 0x0002, 4000, out result);
        Thread.Sleep(500);
        return new Dictionary<string, object> { { "wmPasteSent", true }, { "result", result.ToInt64() } };
    }

    private static void SetClipboardWithRetry(string text)
    {
        Exception last = null;
        for (int i = 0; i < 60; i++)
        {
            try
            {
                // SetDataObject has its own internal retry loop as well; the
                // outer loop covers clipboard managers that hold the clipboard
                // for longer bursts.
                Clipboard.SetDataObject(text ?? "", true, 10, 80);
                return;
            }
            catch (Exception ex) { last = ex; Thread.Sleep(100); }
        }
        throw new InvalidOperationException("Clipboard was busy: " + (last == null ? "" : last.Message));
    }

    private static string GetClipboardText()
    {
        try { return Clipboard.ContainsText(TextDataFormat.UnicodeText) ? Clipboard.GetText(TextDataFormat.UnicodeText) : null; } catch { return null; }
    }

    private static object Paste(int id, string text, bool clearFirst)
    {
        if (id > 0)
        {
            AutomationElement el = Element(id);
            try
            {
                object sip;
                if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sip)) ((ScrollItemPattern)sip).ScrollIntoView();
            }
            catch { }
            Activate();
            el.SetFocus();
            Thread.Sleep(100);
        }
        SetClipboardWithRetry(text);
        if (clearFirst)
        {
            SendKeys.SendWait("^a");
            Thread.Sleep(70);
        }
        SendKeys.SendWait("^v");
        // Do not restore the previous clipboard immediately: clipboard
        // consumers on Windows can still be reading the new data, and
        // replacing it mid-paste injects the old text into the target input.
        Thread.Sleep(450);
        return new Dictionary<string, object> { { "pasted", true }, { "length", (text ?? "").Length } };
    }

    private static object Keys(string keys)
    {
        SendKeys.SendWait(keys);
        Thread.Sleep(120);
        return new Dictionary<string, object> { { "sent", true } };
    }

    private static object Scroll(int id, int lines)
    {
        AutomationElement el = Element(id);
        object pattern;
        if (!el.TryGetCurrentPattern(ScrollPattern.Pattern, out pattern)) throw new InvalidOperationException("Element has no ScrollPattern");
        ScrollPattern sp = (ScrollPattern)pattern;
        if (!sp.Current.VerticallyScrollable) return new Dictionary<string, object> { { "scrolled", false }, { "reason", "not vertically scrollable" } };
        IntPtr before = GetForegroundWindow();
        double current = sp.Current.VerticalScrollPercent;
        double small = sp.Current.VerticalViewSize;
        double delta = lines * Math.Max(1.0, small) / 100.0;
        double target = Math.Max(0, Math.Min(100, current + delta));
        sp.SetScrollPercent(-1, target);
        Thread.Sleep(15);
        if (before != IntPtr.Zero && GetForegroundWindow() != before) RestoreForeground(before);
        return new Dictionary<string, object> { { "scrolled", true }, { "from", current }, { "to", target }, { "viewSize", small } };
    }

    private static object ScrollIntoViewOp(int id)
    {
        AutomationElement el = Element(id);
        object sip;
        if (!el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sip))
            throw new InvalidOperationException("Element has no ScrollItemPattern");
        IntPtr before = GetForegroundWindow();
        ((ScrollItemPattern)sip).ScrollIntoView();
        Thread.Sleep(450);
        IntPtr after = GetForegroundWindow();
        bool restored = false;
        if (before != IntPtr.Zero && after != before) restored = RestoreForeground(before);
        return new Dictionary<string, object> {
            { "scrolledIntoView", true }, { "foreground_before", before.ToInt64() },
            { "foreground_after", after.ToInt64() }, { "foreground_restored", restored }
        };
    }

    private static object WindowInfo()
    {
        AutomationElement root = MainRoot();
        return new Dictionary<string, object> {
            { "name", root.Current.Name }, { "class", root.Current.ClassName }, { "handle", _mainHandle.ToInt64() },
            { "foreground", GetForegroundWindow().ToInt64() }
        };
    }
}
