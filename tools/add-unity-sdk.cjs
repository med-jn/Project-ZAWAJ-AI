// ZAWAJ AI — يضيف مكتبة Unity Ads SDK الناقصة إلى android/app/build.gradle
// الاستعمال (من جذر المشروع):  node tools\add-unity-sdk.js
// لا يمسّ versionCode/versionName ويحافظ على نهايات الأسطر. آمن للتكرار.
const fs = require('fs');
const path = require('path');
const file = path.join(process.cwd(), 'android', 'app', 'build.gradle');
if (!fs.existsSync(file)) { console.error('❌ لم أجد ' + file + ' — شغّل الأمر من جذر المشروع'); process.exit(1); }

const src = fs.readFileSync(file, 'utf8');
if (/com\.unity3d\.ads:unity-ads:/.test(src)) { console.log('✅ المكتبة موجودة مسبقًا — لا تغيير'); process.exit(0); }

const nl = src.includes('\r\n') ? '\r\n' : '\n';
const anchor = /^([ \t]*)implementation\s+['"]com\.google\.ads\.mediation:facebook:[^'"]+['"][ \t]*$/m;
const m = src.match(anchor);
if (!m) { console.error('❌ لم أجد سطر محوّل Meta في build.gradle — أرسل الملف لي'); process.exit(1); }

const line = m[1] + "implementation 'com.unity3d.ads:unity-ads:4.22.0'";
const out = src.replace(anchor, (all) => all + nl + line);
fs.writeFileSync(file, out, 'utf8');
console.log('✅ أُضيف: com.unity3d.ads:unity-ads:4.22.0');
