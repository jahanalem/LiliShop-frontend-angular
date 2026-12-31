// Optional synthetic C6 fixture only. Run from the Angular root with a built
// browser bundle. No production host, customer credentials or write forwarding.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');

async function run() {
  const [nonce,directory] = process.argv.slice(2);
  if (!/^[a-f0-9]{32}$/i.test(nonce) || !directory)
    throw Error('Expected the disposable C6 run ID and browser build directory');
  const root = fs.realpathSync(directory);
  if (!fs.statSync(path.join(root,'index.html')).isFile()) throw Error('Missing SPA');
  const marker = path.join(os.tmpdir(),'lili-workflow-'+nonce);
  for (let i=0; i<180 && !fs.existsSync(marker+'.json'); i++) await delay(500);
  const fixture = JSON.parse(fs.readFileSync(marker+'.json','utf8'));
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(fixture.url) ||
      ![fixture.order,fixture.owner].every(n=>Number.isSafeInteger(n) && n>0))
    throw Error('Invalid loopback fixture');

  const content = {'.js':'text/javascript','.html':'text/html','.css':'text/css',
    '.json':'application/json','.woff2':'font/woff2','.svg':'image/svg+xml','.ico':'image/x-icon'};
  const server = http.createServer((req,res)=>{
    const reject = () => { res.writeHead(404); res.end(); };
    if (req.method!=='GET') return reject();
    if (/^\/api\/(operations\/)?(orders\/\d+\/)?workflow(\?|$)/.test(req.url)) {
      const headers = {'X-A4-Owner':String(fixture.owner),
        'X-A4-Role':req.url.startsWith('/api/operations/')?'SuperAdmin':'Member'};
      const proxy = http.get(fixture.url+req.url,{headers},response=>{
        res.writeHead(response.statusCode,{'Content-Type':'application/json','Cache-Control':'no-store'});
        response.pipe(res);
      });
      proxy.on('error',()=>{ res.writeHead(502); res.end(); });
      return;
    }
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
      browser:'electron',spec:['cypress/e2e/workflow-c6.cy.ts'],
      config:{baseUrl:'http://127.0.0.1:'+server.address().port,expose:{c6Order:fixture.order},
        video:false,trashAssetsBeforeRuns:false,blockHosts:['*.stripe.com','fonts.googleapis.com','fonts.gstatic.com']}
    });
    if (result.failures || result.totalPassed!==4 || result.totalFailed) throw Error('C6 checks incomplete');
  } finally {
    server.close();
    server.closeAllConnections();
    fs.writeFileSync(marker+'.done','done',{flag:'wx'});
  }
}

run().catch(error=>{ console.error(error); process.exitCode=1; });
