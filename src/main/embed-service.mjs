// Separate system node process for embeddings (Transformers.js, all-MiniLM).
// Protocol: line-delimited JSON on stdin {id, texts:[...]} -> stdout {id, vectors:[[...]]}.
// Moved out of Electron because onnxruntime-node is built for the system node ABI.
import readline from 'node:readline';

let extractorP = null;
async function getExtractor() {
  if (!extractorP) {
    extractorP = (async () => {
      const { pipeline, env } = await import('@xenova/transformers');
      env.allowLocalModels = false;
      // English retrieval model (accurate, 384-dim); the instruction prefix applies to the query only
      return pipeline('feature-extraction', 'Xenova/bge-small-en-v1.5', { quantized: true });
    })();
  }
  return extractorP;
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  try {
    const ex = await getExtractor();
    const out = await ex(msg.texts, { pooling: 'mean', normalize: true });
    process.stdout.write(`${JSON.stringify({ id: msg.id, vectors: out.tolist() })}\n`);
  } catch (e) {
    process.stdout.write(`${JSON.stringify({ id: msg.id, error: String((e && e.message) || e) })}\n`);
  }
});

process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
