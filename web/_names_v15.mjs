import fs from 'node:fs';

const buf = fs.readFileSync('public/models/ark9.glb');
const jsonLen = buf.readUInt32LE(12);
const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
const names = (json.nodes || []).map((n) => n.name || '');
const hit = names.filter((n) => /aps|smoke|smk|defen|launch|pod|counter/i.test(n));
console.log(JSON.stringify({ total: names.length, hit }, null, 1));
const meshes = (json.meshes || []).map((m) => m.name || '');
console.log('meshes:', JSON.stringify(meshes.filter((n) => /aps|smoke|smk|defen|launch|pod/i.test(n)), null, 1));