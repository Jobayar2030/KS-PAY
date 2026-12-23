# KS Pay

নিজের নামে auto payment gateway website — bKash / Nagad / Rocket / Upay personal নম্বরে
Send Money, Android phone-এ আসা SMS দিয়ে auto verify, merchant site-এ signed webhook।

> ⚠️ KS Pay licensed bank/payment gateway নয়। এটি SMS-verification system:
> টাকা সরাসরি merchant-এর নিজের MFS নম্বরে যায়। Personal নম্বরে commercial
> collection MFS terms-এর বিরুদ্ধে হতে পারে, নম্বর restrict/ban-এর ঝুঁকি merchant-এর।
> Production-এ licensed gateway/merchant account ব্যবহার করাই নিরাপদ।

## Features

- Landing page (KS Pay branding, Bengali + English), free pricing
- Merchant register/login (scrypt hash, session cookie), dashboard
- API key create/revoke (একবারই দেখায়, hash store হয়)
- Payment methods: bKash/Nagad/Rocket/Upay নম্বর + on/off
- Hosted checkout `/pay/{id}`: amount, 15m countdown, method cards, copy number,
  sender + TrxID claim, polling, success redirect
- SMS auto verification (claim-first ও SMS-first দুটোই), duplicate TrxID idempotent
- HMAC-SHA256 signed webhook (`X-KSPay-Signature: sha256=...`), delivery record
- Admin panel `/admin` (সব control): site name/tagline/logo text/support, maintenance mode, checkout settings (EPS card, expiry, cancel text), payment method labels/on-off/default numbers, merchants enable/disable + per-merchant numbers/webhook/device key, payments search/approve/reject, API keys list/revoke, stats
- আসল brand logo: `bkash.png`, `nagad.png`, `rocket.png`, `upay.png` (checkout/landing/dashboard/admin-এ); EPS styled wordmark
- কোনো external dependency নাই — শুধু Node built-in

## Run locally

```bash
cd ks-pay
ADMIN_PASS=your-strong-password PORT=3000 node server.js
# http://localhost:3000
```

## Deploy (Render)

1. এই folder GitHub repo-তে upload করুন (data/db.json বাদে)।
2. Render → New Web Service → repo select করুন।
3. Build command: খালি / `echo ok` — Start command: `node server.js`
4. Environment variables:
   - `ADMIN_PASS` = শক্ত admin password (নিজে বসান, chat-এ পাঠাবেন না)
   - `SITE_URL` = `https://your-service.onrender.com` (deploy-এর পরের URL)
   - `PORT` Render নিজে দেয়, বসানোর দরকার নাই
5. Deploy Live হলে site খুলে merchant register করুন, dashboard-এ নিজের
   bKash/Nagad নম্বর বসান, API key বানান।

> Data `data/db.json`-এ থাকে। Render free tier-এ restart/redeploy-এ file
> হারাতে পারে — স্থায়ী ব্যবহারে persistent disk বা database (Postgres) লাগবে।

## API

### Create payment

```bash
curl -X POST https://YOUR-SITE/api/v1/payments/create \
  -H "Authorization: Bearer ksp_live_XXXX" \
  -H "Content-Type: application/json" \
  -d '{"amount":85,"order_id":"ORD-123","customer_name":"Rahim","customer_phone":"01XXXXXXXXX",
       "redirect_url":"https://yoursite.com/success","cancel_url":"https://yoursite.com/cancel",
       "webhook_url":"https://yoursite.com/kspay-webhook"}'
```

Response: `{ "status": true, "payment_id": "pay_...", "payment_url": "https://YOUR-SITE/pay/pay_...", ... }`
Customer-কে `payment_url`-এ redirect করুন।

### Verify payment

```bash
curl https://YOUR-SITE/api/v1/payments/pay_XXXX -H "Authorization: Bearer ksp_live_XXXX"
```

`payment_status`: `pending` / `completed` / `failed` / `expired`।
Diamond/product দেওয়ার আগে server-side verify করুন, শুধু redirect বিশ্বাস করবেন না।

### Webhook

Payment completed হলে KS Pay merchant-এর webhook URL-এ POST পাঠায়:

```json
{"event":"payment.completed","payment_id":"pay_...","order_id":"ORD-123","amount":85,
 "currency":"BDT","status":"completed","trx_id":"ABC123","payment_method":"bkash",
 "sender_number":"01XXXXXXXXX","completed_at":1234567890}
```

Header: `X-KSPay-Signature: sha256=<HMAC-SHA256(raw body, webhook secret)>`
Webhook secret dashboard-এ দেখা যায়। Signature verify + amount/order match +
idempotent handling (একই webhook দুইবার এলেও একবারই credit) merchant site-এর দায়িত্ব।

## Android SMS app

Register-এর সময় একবার **Device Key** দেখায় (হারালে dashboard থেকে নতুন বানান,
পুরনো বন্ধ হয়ে যাবে)। FireSmsPay-ধাঁচের Android app-এ বসান:

- Server URL: `https://YOUR-SITE/api/sms`
- Header: `X-KS-Device-Key: ksp_dev_XXXX`
- Body: `{"text":"<full SMS text>"}` — test-এর জন্য `{"ping":true}`

App শুধু bKash/Nagad/Rocket/Upay money-received SMS forward করবে, OTP/personal SMS নয়।
যে phone-এ টাকা আসে সেটা on + internet-এ রাখতে হবে, battery optimization off রাখুন।
সম্ভব হলে আলাদা spare phone/SIM ব্যবহার করুন — SMS permission মানে ওই phone-এর
সব financial SMS app পড়তে পারে।

## Security notes

- Password scrypt hash, API/device key hash store হয়, session HttpOnly cookie।
- `ADMIN_PASS` শক্ত রাখুন; HTTPS ছাড়া production চালাবেন না।
- Webhook secret কারো সাথে share করবেন না; signature ছাড়া webhook বিশ্বাস করবেন না।
- Amount exact match না হলে auto-complete হয় না — admin manual approve fallback আছে।
- এক TrxID একবারই credit হয়; duplicate SMS/claim idempotent।

## FIRE DIAMOND BD integration (পরের ধাপ)

FIRE site থেকে order-এর সময় KS Pay API দিয়ে payment create করে customer-কে
`payment_url`-এ পাঠানো, আর KS Pay webhook পেলে FIRE order `PROCESSING` করা —
এই integration এখনো করা হয়নি, KS Pay deploy + merchant setup-এর পর করা যাবে।

## Design customization
Admin → 🎨 Design: primary/background/card/button/text/checkout accent color pickers (+hex), logo initials, hero title/subtitle, button text, footer text, landing feature texts. Save করলেই landing/dashboard/checkout-এ CSS variables দিয়ে apply হয়। Reset Default Design বাটনও আছে। Default palette: deep violet/indigo + cyan/teal gradient, white cards, dark/light toggle (🌙/☀️, localStorage-এ মনে থাকে)।
Images: `hero.webp` (landing hero), `logo.webp` (nav/footer/checkout avatar/favicon) — repo-তে এই দুইটাই তুলতে হবে, `media-generation-*.webp` original গুলো duplicate, তুলবেন না।
