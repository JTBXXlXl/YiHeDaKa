const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../.test-build/config/env.js'),'utf8');
const API='https://yhdk.yihetiancheng.top/api/v1';
const LOCAL=require('../.test-build/config/local-api.override.js').localApiOverride.replace(/\/+$/,'');
function localRequire(id){
  assert.equal(id,'./local-api.override');
  return {localApiOverride:LOCAL};
}

test('only develop selects the local API; all other versions and missing APIs select public HTTPS',()=>{
  const versions=['develop','trial','release','audit','',undefined];
  for(const envVersion of versions)for(const platform of ['android','ios','devtools',undefined]){
    const exports={};
    vm.runInNewContext(source,{exports,console:{info(){}},wx:{
      getAccountInfoSync:()=>({miniProgram:{envVersion}}),
      getDeviceInfo:()=>({platform}),getSystemInfoSync:()=>({platform}),
      getStorageSync:()=> 'http://192.168.31.18:3000/api/v1',
    },require:localRequire});
    assert.equal(exports.env.apiBaseUrl,envVersion==='develop'?LOCAL:API,`${envVersion}/${platform}`);
  }
  for(const wx of [{},{getAccountInfoSync(){throw new Error('API unavailable')}},{getAccountInfoSync:()=>({})}]){
    const exports={};vm.runInNewContext(source,{exports,wx,require:localRequire,console:{info(){}}});
    assert.equal(exports.env.apiBaseUrl,API);assert.equal(exports.env.name,'production');
  }
});

test('homepage and login use the local API only in develop and public API in other versions',async()=>{
  for(const envVersion of ['develop','trial','release','audit']){
    const build=path.resolve(__dirname,'../.test-build')+path.sep;
    for(const file of Object.keys(require.cache))if(file.startsWith(build))delete require.cache[file];
    const storage=new Map(),calls=[];
    global.getCurrentPages=()=>[];
    global.wx={
      getAccountInfoSync:()=>({miniProgram:{envVersion}}),
      getStorageSync:key=>storage.get(key)||'',setStorageSync:(key,value)=>storage.set(key,value),
      removeStorageSync:key=>storage.delete(key),getStorageInfoSync:()=>({keys:[...storage.keys()]}),
      login:options=>options.success({code:'mock-wechat-code'}),
      request:options=>{
        calls.push(options);
        const data=options.url.endsWith('/auth/wechat-login')
          ?{accessToken:'mock-access',refreshToken:'mock-refresh',accessExpiresAt:'2099-01-01T00:00:00Z',refreshExpiresAt:'2099-02-01T00:00:00Z',user:{id:'mock-user',status:'ACTIVE',themeId:'grow-together'}}
          :{items:[],total:0,page:1,pageSize:5};
        options.success({statusCode:200,header:{},data:{code:'OK',message:'ok',data}});
      },
    };
    const {groupService}=require('../.test-build/services/groups.js');
    const {login}=require('../.test-build/services/auth.js');
    await groupService.discover('',1,5);
    await login();
    const base=envVersion==='develop'?LOCAL:API;
    assert.equal(calls[0].url,base+'/groups/discover?page=1&pageSize=5');
    const auth=calls.find(call=>call.url===base+'/auth/wechat-login');
    assert.ok(auth,envVersion);assert.equal(auth.method,'POST');
    assert.deepEqual(auth.data,{code:'mock-wechat-code'});
    for(const call of calls)assert.ok(call.url.startsWith(base+'/'),call.url);
  }
});

test('public domain validation remains enabled',()=>{
  assert.equal(require('../project.config.json').setting.urlCheck,true);
});

test('native runtime dependencies retain the required development API configuration',()=>{
  const graph=require('../docs/package-size-review/dependencies.json');
  assert.ok(graph.modules.some(module=>module.path==='config/local-api.override.js'));
});
