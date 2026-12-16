import { readdir, readFile } from 'node:fs/promises';
import express from 'express';
import { Ollama } from 'ollama';
import { ChatOllama, OllamaEmbeddings } from '@langchain/ollama';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { MemoryVectorStore } from '@langchain/classic/vectorstores/memory';
import { ChatPromptTemplate } from '@langchain/core/prompts';

const baseUrl = process.env.OLLAMA_HOST;
const ollama = new Ollama({ host: baseUrl });
const embeddings = new OllamaEmbeddings({ baseUrl, model: 'embeddinggemma:latest' });
const chat = new ChatOllama({ baseUrl, model: 'qwen2.5:1.5b', temperature: 0, numPredict: 160, numThread: 4 });

const { models } = await ollama.list();
for (const model of [embeddings.model, chat.model]) {
  if (models.some(m => m.name === model)) continue;
  console.log('Скачиваю', model);
  const progress = await ollama.pull({ model, stream: true });
  let last = 0;
  for await (const { completed, total } of progress) {
    const percent = Math.floor(100 * completed / total);
    if (total > 1000000 && percent >= last + 10) {
      console.log(model, percent + '%');
      last = percent;
    }
  }
}

const files = (await readdir('docs')).filter(file => file.endsWith('.txt'));
const docs = await Promise.all(files.map(async file => ({
  pageContent: await readFile('docs/' + file, 'utf8'),
  metadata: { file }
})));
const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 200, chunkOverlap: 30 });
const chunks = await splitter.splitDocuments(docs);
const store = await MemoryVectorStore.fromDocuments(chunks, embeddings);

const unknown = 'В справке нет ответа на этот вопрос.';
const chain = ChatPromptTemplate.fromMessages([
  ['system', 'Кратко ответь по-русски только по справке. Если ответа нет, напиши «' + unknown + '»'],
  ['human', 'Справка:\n{context}\n\nВопрос: {question}']
]).pipe(chat);

const app = express();
app.use(express.json());
app.get('/', (_, res) => res.sendFile('index.html', { root: '.' }));
app.post('/ask', async (req, res) => {
  const question = req.body?.question;
  if (typeof question !== 'string' || !question.trim() || question.length > 500) {
    return res.status(400).json({ answer: 'Введите вопрос до 500 символов.' });
  }

  const matches = await store.similaritySearchWithScore(question.trim(), 3);
  const threshold = Math.max(0.39, (matches[0]?.[1] ?? 0) - 0.1);
  const sources = matches.filter(([, score]) => score >= threshold)
    .map(([doc]) => ({ file: doc.metadata.file, text: doc.pageContent }));
  if (!sources.length) return res.json({ answer: unknown, sources });

  const context = sources.map(s => s.text).join('\n\n');
  const reply = await chain.invoke({ question, context });
  res.json({ answer: reply.text, sources });
});

app.listen(3000, () => console.log('Справка готова'));
