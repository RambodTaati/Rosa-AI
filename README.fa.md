<div dir="rtl" lang="fa">

<p align="center">
  <img src="docs/assets/banner.png" alt="رُزا — دستیار هوش مصنوعی محلی، فارسی و متن‌باز" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/RambodTaati/Rosa-AI/releases/latest"><img src="https://img.shields.io/github/v/release/RambodTaati/Rosa-AI?style=flat-square&color=10b981" alt="آخرین انتشار" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0c8a60?style=flat-square" alt="مجوز MIT" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-2f384c?style=flat-square" alt="ویندوز و لینوکس" />
  <a href="https://github.com/RambodTaati/Rosa-AI/stargazers"><img src="https://img.shields.io/github/stars/RambodTaati/Rosa-AI?style=flat-square&color=10b981" alt="ستاره‌های گیت‌هاب" /></a>
  <a href="https://github.com/RambodTaati/Rosa-AI/releases"><img src="https://img.shields.io/github/downloads/RambodTaati/Rosa-AI/total?style=flat-square&color=0c8a60" alt="مجموع دانلود" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.fa.md">فارسی</a> ·
  <a href="README.ar.md">العربية</a> ·
  <a href="README.tr.md">Türkçe</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.ru.md">Русский</a> ·
  <a href="README.zh.md">中文</a>
</p>

رُزا یک همراه دسکتاپ برای مدل‌های محلی است. ظاهر و جریان مدل محلی از Strata پیروی می‌کند. زبان پیش‌فرض فارسی است و رابط راست‌به‌چپ است. از تنظیمات می‌توان انگلیسی، عربی، ترکی، آلمانی، فرانسوی، اسپانیایی، روسی و چینی را هم انتخاب کرد. عربی هم راست‌به‌چپ است. فارسی و عربی از قلم وزیرمتن استفاده می‌کنند.

همه داده‌ها داخل پوشه نصب می‌مانند: `data`، `engine` و `models`.

## تصویرها

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/chat-fa.png" alt="گفتگوی فارسی در رُزا" /></td>
    <td width="33%"><img src="docs/screenshots/marketplace.png" alt="بازارچه مهارت‌ها در رُزا" /></td>
    <td width="33%"><img src="docs/screenshots/models.png" alt="فهرست مدل‌ها در رُزا" /></td>
  </tr>
  <tr>
    <td align="center">گفتگوی فارسی</td>
    <td align="center">بازارچه مهارت‌ها</td>
    <td align="center">مدل‌ها</td>
  </tr>
</table>

## ویژگی‌ها

| بخش | کار رُزا |
| --- | --- |
| رابط | چیدمان به سبک Strata، انتخاب زبان، و راست‌به‌چپ برای فارسی و عربی |
| مدل محلی | اجرا از طریق Strata یا موتور llama.cpp همراه برنامه |
| فهرست مدل‌ها | نصب مدل از فهرست، از جمله Qwen4 |
| عامل | حلقه عامل بدون سقف گام. قدم ناموفق با روش دیگری ادامه پیدا می‌کند تا نتیجه بررسی شود یا توقف را بزنید |
| ادامه کار | کار نیمه‌تمام پس از راه‌اندازی دوباره ادامه پیدا می‌کند |
| یادگیری | مهارت، ابزار و حافظه‌ای که رُزا می‌تواند از گفتگو یاد بگیرد |
| همگام‌سازی همتا | جفت‌شدن چند رُزا در شبکه محلی و همگام‌سازی مهارت، ابزار و حافظه. گفتگوها رد و بدل نمی‌شوند |
| فضاهای کاری | گروه‌بندی گفتگوها و پیوند اختیاری به پوشه پروژه |
| صف پیام | صف کردن پیام بعدی هنگام پاسخ |
| بازارچه | دیدن مهارت‌ها و ابزارهای جامعه از مخزن گیت‌هاب تنظیم‌شده |
| سرویس | رابط محلی سازگار با OpenAI و Anthropic برای ابزارهای دیگر، در صورت نیاز |

## زبان‌ها

پیش‌فرض فارسی (`fa`) است. در تنظیمات و اجرای اول می‌توان انگلیسی (`en`)، عربی (`ar`)، ترکی (`tr`)، آلمانی (`de`)، فرانسوی (`fr`)، اسپانیایی (`es`)، روسی (`ru`) یا چینی (`zh`) را انتخاب کرد. پاسخ عامل به زبان انتخاب‌شده است.

## شروع سریع

<table width="100%">
  <tr>
    <th width="50%">ویندوز</th>
    <th width="50%">لینوکس</th>
  </tr>
  <tr>
    <td width="50%">
      <p>بدون نیاز به مدیر:</p>
      <pre dir="ltr" style="white-space:pre-wrap;overflow-wrap:anywhere"><code>irm https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.ps1 | iex</code></pre>
      <p>پوشه پیش‌فرض: <code>%LOCALAPPDATA%\Rosa AI</code>، یا پوشه‌ای که انتخاب می‌کنید.</p>
    </td>
    <td width="50%">
      <pre dir="ltr" style="white-space:pre-wrap;overflow-wrap:anywhere"><code>curl -fsSL https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.sh | bash</code></pre>
      <p>پوشه پیش‌فرض: <code>~/.local/share/rosa-ai</code>. با <code>ROSA_INSTALL_ROOT</code> می‌توان <code>~/rosa</code> را هم به کار برد.</p>
    </td>
  </tr>
</table>

نصب‌کننده آخرین انتشار گیت‌هاب را می‌گیرد، SHA-256 را بررسی می‌کند، هنگام ارتقا از داده پشتیبان می‌گیرد و میانبر می‌سازد.

## ساخت از منبع

Node.js 22 یا جدیدتر لازم است.

```bash
npm install
npm test
npm run dev
```

ویندوز:

```powershell
npm run dist:win
```

خروجی‌ها: `dist\win-unpacked\rosa.exe`، نصب‌کننده NSIS و نسخه قابل حمل.

لینوکس:

```bash
npm run dist:linux
```

خروجی‌ها: `dist/rosa.AppImage` و `dist/rosa.tar.gz`.

## بازارچه

پوشه `community/` مهارت‌ها و ابزارهای جامعه را نگه می‌دارد. قالب در [`community/FORMAT.md`](community/FORMAT.md) و طرح در [`community/schema.json`](community/schema.json) است. در برنامه، صفحه «بازارچه مهارت‌ها» فهرست را از مخزن تنظیم‌شده می‌خواند. پیش‌فرض `RambodTaati/Rosa-AI` است.

وقتی رُزا مهارتی یاد می‌گیرد یا ابزاری می‌سازد، کارت «اشتراک در گیت‌هاب؟» نشان داده می‌شود. هیچ چیزی بدون کلیک کاربر بارگذاری نمی‌شود. پیش از اشتراک، متن دقیق و نتیجه پاک‌سازی راز، مسیر، IP، ایمیل و تلفن نشان داده می‌شود. ابزار نصب‌شده از جامعه تا بازبینی و اجازه اجرا نمی‌شود.

اتصال گیت‌هاب با توکن دسترسی شخصی دقیق انجام می‌شود. توکن در پوشه `data` می‌ماند و در گزارش نوشته نمی‌شود.

## پرسش‌های رایج

**آیا رُزا به حساب ابری نیاز دارد؟**  
خیر. مسیر پیش‌فرض مدل محلی از طریق Strata یا llama.cpp است. ارائه‌دهنده ابری اختیاری است و تا وارد کردن کلید خاموش می‌ماند.

**داده‌ها کجا ذخیره می‌شوند؟**  
داخل پوشه نصب، در `data`، `engine` و `models`. رُزا به AppData برنمی‌گردد.

**چطور دانلود را بررسی کنم؟**  
نصب‌کننده‌ها SHA-256 را با فایل `SHA256SUMS` انتشار مقایسه می‌کنند. می‌توانید هش‌ها را از [آخرین انتشار](https://github.com/RambodTaati/Rosa-AI/releases/latest) هم ببینید.

**می‌توان رابط را به زبانی غیر از فارسی عوض کرد؟**  
بله. اجرای اول و تنظیمات هر نه زبان پشتیبانی‌شده را نشان می‌دهند.

**آیا همگام‌سازی همتا گفتگوها را می‌فرستد؟**  
خیر. پس از جفت‌شدن، مهارت، ابزار و حافظه همگام می‌شوند. گفتگو روی همان دستگاه می‌ماند.

**چطور مهارت یا ابزار جامعه اضافه کنم؟**  
آن را با قالب [`community/FORMAT.md`](community/FORMAT.md) در `community/` بگذارید، `node scripts/validate-community.mjs` را اجرا کنید و درخواست ادغام بفرستید. [`CONTRIBUTING.md`](CONTRIBUTING.md) را ببینید.

## نقشه راه

این موارد برنامه‌اند. تا وقتی در کد فعلی نباشند، منتشرشده حساب نمی‌شوند.

- **دانش RAG** — مجموعه سند محلی که رُزا هنگام پاسخ بتواند جستجو کند
- **همگام‌سازی همتا** — هم‌اکنون در شبکه محلی کار می‌کند؛ کار بیشتر روی جفت‌شدن و پایداری ادامه دارد
- **خوانایی** — پاسخ‌های بلند خواناتر، صفحه‌های فشرده‌تر، و چیدمان راست‌به‌چپ یکدست‌تر

## جامعه

- [مشارکت](CONTRIBUTING.md)
- [آیین رفتار](CODE_OF_CONDUCT.md)
- [امنیت](SECURITY.md)
- [گفتگوها](https://github.com/RambodTaati/Rosa-AI/discussions)
- [اشکال‌ها](https://github.com/RambodTaati/Rosa-AI/issues)

## مجوز

[MIT](LICENSE)

</div>
