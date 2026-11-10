import {guard, receivingAddress, nodes} from './bitcoin.mjs';
try {
  const node = process.argv[2];
  if (!nodes.includes(node)) throw new Error('Usage: node server/show-address.mjs A|B|C');
  await guard();
  console.log(await receivingAddress(node));
} catch(error) { console.error(error.message); process.exitCode = 1; }
