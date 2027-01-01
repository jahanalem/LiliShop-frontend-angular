// Test-only SPA bridge. The disposable C7 host supplies short-lived, synthetic sessions.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');

async function run() {
  const [nonce,directory] = process.argv.slice(2);
  if (!/^[a-f0-9]{32}$/i.test(nonce) || !directory)
    throw Error('Expected the disposable C7 run ID and browser build directory');
  process.env.LILISHOP_C7_BROWSER = nonce;
  const root = fs.realpathSync(directory);
  if (!fs.statSync(path.join(root,'index.html')).isFile()) throw Error('Missing SPA');
  const marker = path.join(os.tmpdir(),'lili-c7-'+nonce);
  for (let i=0; i<180 && !fs.existsSync(marker+'.json'); i++) await delay(500);
  const fixture = JSON.parse(fs.readFileSync(marker+'.json','utf8'));
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(fixture.url) ||
      ![fixture.fixture.order,fixture.fixture.stop].every(n=>Number.isSafeInteger(n) && n>0))
    throw Error('Invalid loopback fixture');

  const content = {'.js':'text/javascript','.html':'text/html','.css':'text/css',
    '.json':'application/json','.woff2':'font/woff2','.svg':'image/svg+xml','.ico':'image/x-icon'};
  const server = http.createServer((req,res)=>{
    const reject = () => { res.writeHead(404); res.end(); };
    if (!['GET','POST'].includes(req.method) &&
        !(req.method==='PUT' && /^\/api\/reviews\/[a-f0-9-]{36}$/i.test(req.url))) return reject();
    // Unrelated shop landing lookups after the authentication UI checks.
    if (req.method==='GET' && /^\/api\/(products(\/(brands|types))?|productattributes\/all)(\?|$)/.test(req.url)) {
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify(req.url.split('?')[0]==='/api/products'?{pageIndex:1,pageSize:12,count:0,data:[]}:[]));
      return;
    }
    if (req.url.startsWith('/api/')) {
      const headers = { ...req.headers, host:new URL(fixture.url).host };
      const proxy = http.request(fixture.url+req.url,{method:req.method,headers},response=>{
        if (res.destroyed || res.writableEnded) { response.destroy(); return; }
        response.on('error',()=>res.destroy());
        res.writeHead(response.statusCode,response.headers);
        response.pipe(res);
      });
      proxy.on('error',()=>{
        if (res.destroyed || res.writableEnded) return;
        if (res.headersSent) { res.destroy(); return; }
        res.writeHead(502);
        res.end();
      });
      res.on('close',()=>proxy.destroy());
      req.pipe(proxy);
      return;
    }
    if (req.method!=='GET') return reject();
    try {
      const route = new URL(req.url,'http://127.0.0.1').pathname;
      if (route.startsWith('/api/')) return reject();
      let file = path.resolve(root,'.'+route);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(root,'index.html');
      file = fs.realpathSync(file);
      if (!file.startsWith(root+path.sep)) return reject();
      res.writeHead(200,{'Content-Type':content[path.extname(file)] || 'application/octet-stream'});
      fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
    } catch { reject(); }
  });

  try {
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    const result = await require('cypress').run({
      configFile:'cypress.c7.config.cjs', browser:'electron',
      spec:['cypress/e2e/checkout-recovery-a6.cy.ts','cypress/e2e/auth/*.cy.ts','cypress/e2e/*integration-c7.cy.ts'],
      config:{baseUrl:'http://127.0.0.1:'+server.address().port,screenshotOnRunFailure:false,
        video:false,trashAssetsBeforeRuns:false,blockHosts:['*.stripe.com','stripe.com','*.googleapis.com','*.gstatic.com','*.google.com','*.facebook.com','*.cloudinary.com']}
    });
    if (result.failures || result.totalPassed!==24 || result.totalFailed || result.totalSkipped || result.totalPending) throw Error('C7 checks incomplete');
  } finally {
    server.close();
    server.closeAllConnections();
    fs.writeFileSync(marker+'.done','done',{flag:'wx'});
  }
}

run().catch(error=>{ console.error(error); process.exitCode=1; });
