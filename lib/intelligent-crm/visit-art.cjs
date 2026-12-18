'use strict';
const paths={
 Home:'M2 11 12 2 22 11 M5 9V21H10V14H14V21H19V9',
 Customers:'M4 21V19Q4 14 10 14T16 19V21Z M10 3a4 4 0 1 0 .01 0 M17 4Q23 7 17 11 M18 14Q22 15 22 21H20',
 Calendar:'M3 5H21V21H3Z M7 2V7 M17 2V7 M3 10H21 M8 15H9 M14 15H15',
 Email:'M2 5H22V19H2Z M3 6L12 14L21 6',
 Actions:'M2 13L9 20L22 6L19 3L9 14L5 10Z',
 Visit:'M3 5L1 15L4 16L7 6Z M21 5L23 15L20 16L17 6Z M7 7L11 6L15 7H17 M16 10L12 9L9 12Q6 12 8 9L11 6 M5 15L12 20L14 19L17 17L19 14L14 10 M9 16L12 19 M12 14L16 17',
 History:'M5 4H19V22H5Z M9 2H15V6H9Z M8 11H16 M8 15H16 M8 19H13',
 Follow:'M3 6V11H8 M3 11A9 9 0 1 1 5 18 M12 7V12L16 14',
 Add:'M10 3a4 4 0 1 0 .01 0 M2 21Q2 14 10 14Q14 14 15 16 M19 13V21 M15 17H23',
 Star:'M10 2Q10 11 2 11Q10 11 10 21Q10 11 18 11Q10 11 10 2Z M19 2V8 M16 5H22 M19 15V21 M16 18H22',
 Company:'M2 21H22 M3 21V9H8 M8 21V3H16V21 M16 7H21V21 M11 7H13 M11 11H13 M11 15H13 M5 13V14 M18 12V13',
 Search:'M10 3a7 7 0 1 0 .01 0 M15 15L22 22',
 Call:'M4 3H8L10 8L7 11Q9 15 14 17L17 14L22 16V20Q21 23 15 21Q5 17 3 8Q2 4 4 3Z',
 Quote:'M5 2H15L20 7V22H5Z M14 2V8H20 M9 12H16 M9 16H15',
 Pin:'M12 22Q-4 5 12 2Q28 5 12 22Z M12 7a3 3 0 1 0 .01 0',
 None:'M12 2a10 10 0 1 0 .01 0 M7 12L10 15L17 8'
};
const icon=name=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
const series=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('');
function brand(){
  return '<div class="brand"><img class="james-signature" src="/assets/james-signature-v2.png" alt="James"><small>Your Life. Designed.</small></div>';
}
function landscape(){
  let seed=391;
  const rand=()=>((seed=seed*16807%2147483647)/2147483647);
  const ridges=[[90,107,73,116,101,133,91,109,61,49,17],[89,126,111,128,143,140,132,106,109,67,57],[122,147,158,149,162,166,147,130,111,92,70],[133,164,175,179,172,192,158,152,125,117,83]];
  return `<svg aria-hidden="true" class="land" viewBox="0 0 1000 230" preserveAspectRatio="none">
  <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#052445" stop-opacity="0"/><stop offset=".5" stop-color="#6d7189"/><stop offset=".69" stop-color="#d19476"/><stop offset="1" stop-color="#001224"/></linearGradient>
  <radialGradient id="sun"><stop stop-color="#fffed7"/><stop offset=".13" stop-color="#ffcc76"/><stop offset=".48" stop-color="#ffab6a" stop-opacity=".54"/><stop offset="1" stop-color="#ffaa66" stop-opacity="0"/></radialGradient>
  <linearGradient id="shade" x2="0" y2="1"><stop stop-color="#001324" stop-opacity="0"/><stop offset="1" stop-color="#001324"/></linearGradient></defs>
  <path fill="url(#sky)" d="M0 0H1000V230H0Z"/><ellipse cx="580" cy="124" rx="335" ry="77" fill="url(#sun)"/>
  ${ridges.map((r,j)=>`<path fill="${['#30446999','#253852bf','#0c2844','#03192d'][j]}" d="M0 230 ${series(501,i=>{
    const x=i*2,k=Math.min(9,Math.floor(x/100)),y=r[k]+(r[k+1]-r[k])*(x-k*100)/100;
    return 'L'+x+' '+Math.round(y+Math.sin(i*.21+j)*2+Math.sin(i*.07)*4-rand()*(j+1)*2);
  })}V230Z"/>`).join('')}
  <ellipse cx="580" cy="124" rx="160" ry="54" opacity=".55" fill="url(#sun)"/><circle cx="580" cy="122" r="6" fill="#fff6ce"/>
  <path fill="url(#shade)" d="M0 122H1000V230H0Z"/></svg>`;
}
const waves=`<svg class="wave" viewBox="0 0 500 150" aria-hidden="true" fill="none">${series(22,i=>`<path stroke="#ffe0a1" stroke-opacity="${.1+i*.009}" stroke-width=".7" d="M0 0 C200 ${110-i*6} 240 ${-100+i*3} 368 ${10+i} S490 ${30+i*4} 520 ${32+i*4}"/>`)}</svg>`;
module.exports={icon,brand,landscape,waves};
