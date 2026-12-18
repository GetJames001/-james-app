'use strict';
const {DatabaseSync}=require('node:sqlite');
const {createJournal}=require('./journal-core.cjs');
function openJournal(config){
 if(process.env.NODE_ENV!=='test'||process.env.JAMES_CRM_OFFLINE_FIXTURE!=='1'||process.env.VERCEL||process.env.VERCEL_ENV)throw Error('FIXTURE_ONLY');
 const db=new DatabaseSync(config.filename);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS fixture_kv(k TEXT PRIMARY KEY,v TEXT NOT NULL);');
 const get=k=>db.prepare('SELECT v FROM fixture_kv WHERE k=?').get(k)?.v??null;
 const cas=(k,old,v)=>old===null?db.prepare('INSERT OR IGNORE INTO fixture_kv(k,v) VALUES(?,?)').run(k,v).changes===1:db.prepare('UPDATE fixture_kv SET v=? WHERE k=? AND v=?').run(v,k,old).changes===1;
 const list=prefix=>db.prepare('SELECT v FROM fixture_kv WHERE substr(k,1,?)=? ORDER BY rowid DESC').all(prefix.length,prefix).map(r=>JSON.parse(r.v));
 return createJournal({...config,get,cas,list,close:()=>db.close()});
}
module.exports={openJournal};
