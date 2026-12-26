/* Extend the existing native vector theme motifs into dedicated login compositions. */
const fs=require('node:fs');
const path=require('node:path');
const { APP_THEMES }=require('../.test-build/constants/themes.js');
const root=path.resolve(__dirname,'..');
const out=path.join(root,'assets/login');fs.mkdirSync(out,{recursive:true});
for(const theme of APP_THEMES.filter(t=>t.category==='simple')){
 const {id,primary,soft,accent,strong,border}=theme;
 const original=fs.readFileSync(path.join(root,'assets/theme-placeholders',id,'cover.svg'),'utf8');
 const motif=original.match(/<g transform="translate\(240 150\)[^>]*>([\s\S]*?)<\/g>/)?.[1];
 if(!motif)throw new Error('Missing vector motif: '+id);
 const mark=(x,y,s=1,fill=primary)=>`<g transform="translate(${x} ${y}) scale(${s})" fill="${fill}" stroke="${strong}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${motif}</g>`;
 const paper=(x,y,rotation=0)=>`<g transform="translate(${x} ${y}) rotate(${rotation} 75 95)"><rect x="6" y="9" width="150" height="190" rx="18" fill="${border}" opacity=".45"/><rect width="150" height="190" rx="18" fill="#FFFFFF" stroke="${border}" stroke-width="2"/><path d="M24 24v142" stroke="${primary}" stroke-width="6" stroke-linecap="round"/><path d="M45 135h74m-74 20h51" stroke="${border}" stroke-width="4" stroke-linecap="round"/></g>`;
 const scene={
  lavender:`<ellipse cx="320" cy="170" rx="178" ry="106" fill="${soft}"/>${paper(262,55,-12)}${mark(337,130,.85)}<ellipse cx="320" cy="170" rx="204" ry="90" transform="rotate(-18 320 170)" fill="none" stroke="${primary}" stroke-width="2" stroke-dasharray="5 9"/>`,
  mint:`<path d="M190 236V130a130 130 0 0 1 260 0v106Z" fill="${soft}"/><path d="M231 203h178l-19 63H250Z" fill="${primary}" opacity=".6"/>${mark(319,121,1.12)}<path d="M320 183v20" stroke="${strong}" stroke-width="3"/><path d="M171 251q149-38 298 0" fill="none" stroke="${border}" stroke-width="2"/>`,
  sky:`<circle cx="320" cy="156" r="116" fill="${soft}"/><path d="M148 229q102-35 172 0t172 0" fill="none" stroke="${primary}" stroke-width="3"/>${mark(320,113,1.35)}<path d="m276 201 30 22 67-56" fill="none" stroke="${strong}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
  apricot:`<path d="M160 230a160 160 0 0 1 320 0Z" fill="${soft}"/><path d="M199 230a121 121 0 0 1 242 0M236 230a84 84 0 0 1 168 0" fill="none" stroke="${border}" stroke-width="2"/>${mark(320,133,1.2)}<path d="M171 250h298" stroke="${strong}" stroke-width="2" stroke-linecap="round"/>`,
  rose:`<ellipse cx="320" cy="167" rx="152" ry="113" fill="${soft}"/><g transform="rotate(-8 320 187)"><rect x="220" y="115" width="200" height="140" rx="16" fill="#FFFFFF" stroke="${border}" stroke-width="2"/><path d="m220 128 100 76 100-76m-200 115 62-56m138 56-62-56" fill="none" stroke="${border}" stroke-width="2"/></g>${mark(320,112,.9)}`,
  teal:`<path d="M145 200q85-47 175 0t175 0v50H145Z" fill="${soft}"/><path d="M145 226q85-47 175 0t175 0" fill="none" stroke="${primary}" stroke-width="3"/>${paper(254,30,10)}${mark(329,104,.82)}<circle cx="443" cy="83" r="20" fill="${accent}" opacity=".65"/>`,
  iris:`<path d="M201 265V132a119 119 0 0 1 238 0v133Z" fill="${soft}" stroke="${border}" stroke-width="2"/>${mark(320,137,1.7)}<path d="M250 264h140" stroke="${strong}" stroke-width="2"/><path d="m320 51 5 10 11 2-8 8 2 12-10-6-10 6 2-12-8-8 11-2Z" fill="${accent}"/>`,
  sage:`<ellipse cx="324" cy="180" rx="160" ry="98" fill="${soft}"/>${paper(242,53,7)}${mark(317,130,1)}<path d="M181 262q46-81 52-115m-31 69q-36-5-32-32 26 1 32 32" fill="none" stroke="${strong}" stroke-width="2"/>`,
  coral:`<path d="M180 203c-44-92 54-175 143-141 72-55 175 14 135 108 36 86-74 140-144 98-69 43-148 5-134-65Z" fill="${soft}"/>${mark(320,142,1.7)}<path d="M232 269q88-36 176 0" fill="none" stroke="${border}" stroke-width="2"/>`,
  lemon:`<circle cx="320" cy="155" r="126" fill="${soft}"/><path d="M263 130h116l-12 133h-92Z" fill="#FFFFFF" stroke="${border}" stroke-width="2"/><path d="M274 194q48-18 96 0l-5 62h-86Z" fill="${accent}" opacity=".7"/><path d="m345 145 14-74" stroke="${strong}" stroke-width="3" stroke-linecap="round"/>${mark(265,123,.8)}`,
  oat:`<path d="M194 259V155a126 126 0 0 1 252 0v104Z" fill="${soft}"/>${paper(242,63,-8)}${mark(317,143,1)}<path d="M206 271h228" stroke="${strong}" stroke-width="2"/><circle cx="444" cy="191" r="18" fill="${accent}"/>`,
  lilac:`<ellipse cx="322" cy="169" rx="154" ry="112" fill="${soft}"/>${paper(245,57,8)}${mark(321,136,1.02)}${mark(435,220,.4,accent)}<path d="M194 99q-26 74 13 133" fill="none" stroke="${border}" stroke-width="2" stroke-dasharray="4 7"/>`,
 }[id];
 const details=`<circle cx="162" cy="94" r="6" fill="${accent}"/><circle cx="473" cy="220" r="4" fill="${primary}"/><path d="M468 84v18m-9-9h18" stroke="${primary}" stroke-width="2" stroke-linecap="round"/>`;
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320">${scene}${details}</svg>`;
 fs.writeFileSync(path.join(out,id+'.svg'),svg);
}
console.log('Generated 12 independent theme login illustrations; existing theme assets untouched.');
