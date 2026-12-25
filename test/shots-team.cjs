// screenshots of the team UI (headless Edge with its own temporary profile; never touches your Edge windows)
//   node test/shots-team.cjs <port>
const path = require("path");
const { chromium } = require(process.env.PW || "C:/Users/ZZHAO3/AppData/Local/npm-cache/_npx/2ca69c37ec51ffae/node_modules/playwright-core");
const port = process.argv[2] || "8818";
const out = n => path.join(__dirname, n);
(async () => {
	const browser = await chromium.launch({ channel: "msedge", headless: true, timeout: 30000 });
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	const errs = []; page.on("pageerror", e => errs.push(e.message));
	await page.goto(`http://127.0.0.1:${port}/?${Date.now()}`, { waitUntil: "load" });
	await page.waitForTimeout(1500);
	await page.screenshot({ path: out("t1.png") });
	await page.click("#bAdd"); await page.waitForTimeout(800);
	await page.screenshot({ path: out("t2.png") });
	await page.keyboard.press("Escape"); await page.waitForTimeout(200);
	await page.hover(".bc >> nth=1"); await page.click(".bc >> nth=1 >> .gear"); await page.waitForTimeout(800);
	await page.screenshot({ path: out("t3.png") });
	await page.evaluate(() => (document.querySelector(".edm .ct").scrollTop = 9999)); await page.waitForTimeout(200);
	await page.screenshot({ path: out("t4.png") });
	await browser.close();
	console.log(errs.length ? errs : "no page errors");
})().catch(e => { console.error(e); process.exit(1); });
