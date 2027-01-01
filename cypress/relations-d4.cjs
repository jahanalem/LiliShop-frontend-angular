// Use a single private HTTPS Kestrel host for both Angular and the D4 API.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {setTimeout: delay} = require('node:timers/promises');

async function run() {
  const id = process.argv[2];
  if (!/^[a-f0-9]{32}$/.test(id)) throw Error('Expected an isolated D4 run ID');
  process.env.LILISHOP_C7_BROWSER = id;
  const marker = path.join(os.tmpdir(),'lili-c7-'+id);
  for (let i=0; i<240 && !fs.existsSync(marker+'.json'); i++) await delay(500);
  const {url} = JSON.parse(fs.readFileSync(marker+'.json','utf8'));
  if (!/^https:\/\/localhost:\d+$/.test(url)) throw Error('Expected loopback HTTPS');
  try {
    const result = await require('cypress').run({
      configFile:'cypress.c7.config.cjs',browser:'electron',spec:'cypress/e2e/relations-d4.cy.ts',
      config:{baseUrl:url,video:false,screenshotOnRunFailure:false,trashAssetsBeforeRuns:false,
        blockHosts:['*.stripe.com','stripe.com','*.paypal.com','*.googleapis.com','*.gstatic.com','*.google.com','*.cloudinary.com']}
    });
    if (result.failures || result.totalPassed!==3 || result.totalFailed || result.totalSkipped || result.totalPending)
      throw Error('D4 and D5c browser journeys incomplete');
  } finally { fs.writeFileSync(marker+'.done','done',{flag:'wx'}); }
}
run().catch(() => { console.error('D4 browser fixture failed'); process.exitCode=1; });
