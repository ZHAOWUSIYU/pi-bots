// screenshots of the add / edit window (headless Edge with its own temporary profile; never touches your Edge windows)
//   node test/shots-team.cjs <port>     -> test/e1.png … e5.png
const path = require("path");
const { chromium } = require(process.env.PW || "C:/Users/ZZHAO3/AppData/Local/npm-cache/_npx/2ca69c37ec51ffae/node_modules/playwright-core");
const port = process.argv[2] || "8818";
const out = n => path.join(__dirname, n);
(async () => {
	const browser = await chromium.launch({ channel: "msedge", headless: true, timeout: 30000 });
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	const errs = []; page.on("pageerror", e => errs.push(e.message));
	await page.goto(`http://127.0.0.1:${port}/?${Date.now()}`, { waitUntil: "load" });
	await page.waitForTimeout(1200);
	await page.click("#bAdd"); await page.waitForTimeout(600);
	await page.fill("#edLabel", "DV-B"); await page.dispatchEvent("#edLabel", "input");
	await page.fill("#edNote", "写 case");
	await page.screenshot({ path: out("e1.png") });
	await page.click(".etabs button >> nth=1"); await page.waitForTimeout(300);
	await page.click(".seg button >> nth=1"); await page.waitForTimeout(300);
	await page.screenshot({ path: out("e2.png") });
	await page.click(".etabs button >> nth=2"); await page.waitForTimeout(300);
	await page.click(".seg button >> nth=1"); await page.waitForTimeout(300);
	await page.click(".li >> text=code-rules"); await page.waitForTimeout(300);
	await page.screenshot({ path: out("e3.png") });
	const name = await page.inputValue("#edName");
	await page.click(".eft .p1"); await page.waitForTimeout(800);
	if (await page.locator("#ed.show").count()) { console.log("save error:", await page.textContent("#edErr")); await page.screenshot({ path: out("e-err.png") }); await page.keyboard.press("Escape"); }
	await page.hover(".bc >> nth=2"); await page.click(".bc >> nth=2 >> .gear"); await page.waitForTimeout(600);
	await page.screenshot({ path: out("e4.png") });
	await page.keyboard.press("Escape"); await page.waitForTimeout(300);
	await page.screenshot({ path: out("e5.png") });
	await browser.close();
	console.log({ name, errs });
})().catch(e => { console.error(e); process.exit(1); });
