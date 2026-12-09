'use strict';
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(value);
const validText = value => typeof value === 'string' && value.trim() && value.length <= 2000;

async function recentTurns({read, compareAndSwap}, scope, command) {
  const append = command.action === 'append_turn';
  const fields = ['action','conversationId','generation',...(append ? ['operationId','question','answer'] : [])];
  if (Object.keys(command).length !== fields.length || fields.some(k => !Object.hasOwn(command,k))) throw Error('INVALID_COMMAND');
  if (!scope || scope.status !== 'ready' || command.conversationId !== scope.conversationId || command.generation !== scope.generation) throw Error('SUPERSEDED');
  if (append && (!validId(command.operationId) || !validText(command.question) || !validText(command.answer))) throw Error('INVALID_COMMAND');
  const key = `james:recent-turns:v1:${scope.accountId}:${scope.conversationId}:${scope.generation}`;
  for (let attempt=0; attempt<8; attempt++) {
    const raw = await read(key);
    const turns = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(turns) || turns.length > 8 || turns.some(t => !t || !validId(t.id) || !validText(t.question) || !validText(t.answer))) throw Error('CORRUPT_HISTORY');
    if (!append) return {turns:turns.map(({question,answer}) => ({question,answer}))};
    const prior = turns.find(t => t.id === command.operationId);
    if (prior) {
      if (prior.question !== command.question || prior.answer !== command.answer) throw Error('OPERATION_REUSED');
      return {status:'saved'};
    }
    turns.push({id:command.operationId,question:command.question,answer:command.answer});
    while (turns.length>8 || Buffer.byteLength(JSON.stringify(turns))>32000) turns.shift();
    if (!turns.length) throw Error('INVALID_COMMAND');
    if (await compareAndSwap(key,raw,JSON.stringify(turns))) return {status:'saved'};
  }
  throw Error('BUSY_RECONCILE');
}
module.exports={recentTurns};
