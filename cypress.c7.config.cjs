const { defineConfig } = require('cypress');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

module.exports = defineConfig({
  allowCypressEnv: false,
  e2e: {
    viewportWidth:1280, viewportHeight:800,
    setupNodeEvents(on) {
      const id = process.env.LILISHOP_C7_BROWSER;
      if (!/^[a-f0-9]{32}$/.test(id)) throw Error('Run with a private C7 instance');
      const data = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'lili-c7-'+id+'.json'),'utf8'));
      on('task', {
        a6Session(role) {
          if (!['buyer','owner','other'].includes(role) || !data[role]) throw Error('Unknown fixture role');
          return {fixture:data.fixture, token:data[role]};
        }
      });
    }
  }
});
