// screenshot of a bot's tool list (headless Edge, own temporary profile)
const { chromium } = require(process.env.PW || "C:/Users/ZZHAO3/AppData/Local/npm-cache/_npx/2ca69c37ec51ffae/node_modules/playwright-core");
(async () => {
	const b = await chromium.launch({ channel: "msedge", headless: true }); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
	await p.goto(`http://127.0.0.1:${process.argv[2]}/?${Date.now()}`); await p.waitForTimeout(1500);
	await p.screenshot({ path: __dirname + "/k0.png" });
	await p.click(".bc >> nth=0 >> .lnk.tools"); await p.waitForTimeout(500);
	await p.screenshot({ path: __dirname + "/k1.png" }); await b.close();
})().catch(e => { console.error(e.message); process.exit(1); });
