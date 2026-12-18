'use strict';
const {brand,landscape,icon,waves}=require('./visit-art.cjs');
const css=require('node:fs').readFileSync(require('node:path').join(__dirname,'visit-cards.css'),'utf8');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
module.exports={brand,landscape,icon,waves,css,esc};
