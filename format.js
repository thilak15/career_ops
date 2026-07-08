const fs = require('fs');
const out = fs.readFileSync('data/pipeline.md', 'utf8');
const lines = out.split('\n');
let pendingIdx = lines.findIndex(l => l.includes('## Pending'));
let procIdx = lines.findIndex(l => l.includes('## Processed'));
if (procIdx === -1) procIdx = lines.length;

const pendingLines = lines.slice(pendingIdx + 1, procIdx).filter(l => l.trim().startsWith('- [ ]'));
console.log(pendingLines.slice(-40).join('\n'));
