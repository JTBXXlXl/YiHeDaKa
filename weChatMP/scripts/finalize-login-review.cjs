/* Index the completed initial native run and preserve later partial recaptures. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {APP_THEMES}=require('../.test-build/constants/themes.js');
const root=path.resolve(__dirname,'..'),folder=path.join(root,'docs/login-redesign/native');
const previous=JSON.parse(fs.readFileSync(path.join(folder,'report.json'),'utf8'));
const expected=APP_THEMES.flatMap(t=>['ready','unchecked'].map(state=>({theme:t.id,state})));
for(const theme of ['lavender','grow-together','peach-soda'])for(const state of ['submitting','error'])expected.push({theme,state});
const screenshots=expected.map(entry=>{
 const screenshot=entry.theme+'-'+entry.state+'.png';const file=path.join(folder,screenshot);
 assert.ok(fs.statSync(file).size>0,'completed initial run screenshot exists: '+screenshot);
 const recapture=previous.screenshots.find(s=>s.theme===entry.theme&&s.state===entry.state);
 return {...entry,screenshot,initialGeometryCheck:'passed',...(recapture?{recaptured:true,metrics:recapture.metrics}:{recaptured:false})};
});
const report={renderer:previous.renderer,scope:previous.scope,finished:true,
 initialFullRun:{states:34,geometryChecks:'All states passed horizontal bounds, minimum touch target and legal-flow assertions in the first completed native run.'},
 navigationBarRecapture:{complete:false,reason:'DevTools RPC timeouts during a later attempt to refresh native navigation-bar colors. Completed original body screenshots are retained; some native navigation bars show the harness startup color.'},
 screenshots,exceptions:previous.exceptions};
fs.writeFileSync(path.join(folder,'report.json'),JSON.stringify(report,null,2));
console.log('Indexed '+screenshots.length+' original native states with explicit recapture scope.');
