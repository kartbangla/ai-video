# হ্যালোঅর্ডার

অনলাইন দোকানে অর্ডার পড়লেই এআই কাস্টমারকে ফোন করে, বাংলায় কথা বলে, আর ড্যাশবোর্ডে অর্ডার কনফার্ম করে।

## চালানো

Node.js 22.13 বা নতুন লাগবে।

```bash
npm install
npm start        # http://localhost:3000
npm test
```

কোনো API key ছাড়াই চলে: কল বাজে ব্রাউজারে (টেস্ট ফোন), আর কথা বলে একটা তৈরি সংলাপ।

## আসল এআই ও ফোন

`.env.example` কপি করে `.env` বানান।

| কী | কেন |
|---|---|
| `ANTHROPIC_API_KEY` | আসল এআই কথোপকথন। মডেল বদলাতে `AI_MODEL` |
| `TWILIO_*` | আসল ফোন কল। `BASE_URL` ইন্টারনেট থেকে খোলা যায় এমন https ঠিকানা হতে হবে |

আসল কলে টাকা খরচ হয়, তাই প্রতিটি দোকান হাতে অনুমোদন করতে হয়:

```bash
npm run admin -- list
npm run admin -- approve <store-id>
npm run admin -- number <store-id> +1...   # এই নম্বরে আসা কল ওই দোকানের (Twilio-তে voice webhook: /voice/twilio/inbound)
```

## কার্ট বাংলা যুক্ত করা

কার্ট বাংলার সাইট যে ফরম্যাটে কলের অনুরোধ পাঠায় (`lib/order-call.ts`), `/api/v1/integrations/call-requests` সেটাই নেয়, আর একই ফরম্যাটে ফল ফেরত পাঠায়। দেরি, কলের সময়সীমা ও পুনরায় চেষ্টা সাইটের অ্যাডমিন থেকে চলে।

1. সাইটের `API_URL` বদলে `<BASE_URL>/api/v1` করুন।
2. "সংযোগ" পেজের API key ও Secret সাইটের Admin → Settings-এ বসান।
3. "সংযোগ" পেজে ফলাফলের লিংক দিন: `https://kartbangla.com/api/webhooks/sworborno`

## কোড কোথায়

- `src/engine/calls.js`: কলের পুরো জীবন (অপেক্ষা, রিং, কথা, ফলাফল, আবার কল)
- `src/engine/claude.js`, `script.js`: এআই এজেন্ট ও তৈরি সংলাপ
- `src/engine/tools.js`: এজেন্ট অর্ডারে যা যা করতে পারে
- `src/engine/twilio.js`: ফোন সার্ভিস। লোকাল কোম্পানি যোগ করতে হলে এর মতো আরেকটা ফাইল লাগবে
- `src/web/`: পেজ, API, WooCommerce ওয়েবহুক

ডেটা থাকে একটা SQLite ফাইলে (`DATABASE_PATH`)। একটাই সার্ভার প্রসেস চালান, আর ফাইলটির ব্যাকআপ রাখুন।
