// Small diagnostic CLI for the native automation bridge.
// Usage: node scripts/ui-probe.mjs snapshot
//        node scripts/ui-probe.mjs call '{"op":"window","args":{}}'
import { DoubaoUi, nodeBrief } from '../server/uia.mjs'

const [command = 'snapshot', rawArgs = '{}'] = process.argv.slice(2)
const args = JSON.parse(rawArgs)
const ui = new DoubaoUi()
try {
  if (command === 'snapshot') {
    const result = await ui.snapshot(args)
    const nodes = result.nodes.map(nodeBrief)
    console.log(JSON.stringify({ ...result, nodes }, null, 2))
  } else if (command === 'document') {
    console.log(JSON.stringify(await ui.documentText(), null, 2))
  } else if (command === 'call') {
    console.log(JSON.stringify(await ui.request(args.op, args.args ?? {}), null, 2))
  } else {
    console.error('Use snapshot | document | call')
    process.exitCode = 2
  }
} finally {
  ui.close()
}
