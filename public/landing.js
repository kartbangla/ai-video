const $ = (id) => document.getElementById(id);
const bn = (n) => new Intl.NumberFormat('bn-BD').format(n);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const script = [
  ['a', 'আসসালামু আলাইকুম। আপনি একটি জামদানি শাড়ি অর্ডার করেছেন, মোট ২,৫৩০ টাকা। কনফার্ম করব?'],
  ['c', 'হ্যাঁ, তবে ঠিকানাটা মিরপুর ১১ হবে।'],
  ['a', 'মিরপুর ১১ করে দিলাম। বাকি সব ঠিক আছে?', () => { $('addr').textContent = 'মিরপুর ১১, ঢাকা'; $('addr').classList.add('changed'); }],
  ['c', 'জি, পাঠিয়ে দেন।'],
  ['a', 'ধন্যবাদ, আপনার অর্ডার কনফার্ম হয়েছে।'],
];
let run = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, calm ? 0 : ms));
async function play() {
  const me = ++run;
  $('lines').replaceChildren();
  $('slip').classList.remove('done');
  $('addr').textContent = 'মিরপুর ১০, ঢাকা';
  $('addr').classList.remove('changed');
  if (!calm) {
    for (let s = Number($('delay').value), step = Math.max(1, Math.ceil(s / 12)); s > 0; s -= step) {
      $('talk-state').textContent = `${bn(s)} সেকেন্ড পরে কল যাবে`;
      await wait(220);
      if (me !== run) return;
    }
    $('talk-state').textContent = 'রিং হচ্ছে';
    await wait(1100);
  }
  for (const [who, line, then] of script) {
    if (me !== run) return;
    $('talk-state').textContent = 'কথা চলছে';
    const li = document.createElement('li');
    li.className = who;
    li.textContent = line;
    $('lines').append(li);
    then?.();
    await wait(1500 + line.length * 14);
  }
  if (me !== run) return;
  $('talk-state').textContent = 'কল শেষ';
  $('slip').classList.add('done');
}
$('delay').addEventListener('input', () => { $('secs').textContent = bn($('delay').value); });
$('delay').addEventListener('change', play);
$('replay').addEventListener('click', play);
play();

if (!calm && 'IntersectionObserver' in window) {
  const seen = new IntersectionObserver((list) => list.forEach((x) => { if (x.isIntersecting) { x.target.classList.add('in'); seen.unobserve(x.target); } }), { rootMargin: '0px 0px -8% 0px' });
  for (const n of document.querySelectorAll('.how h2, .how li, .show > *, .close .wrap, .band h2, .cases article, .connect > *, .faq > *')) {
    if (n.getBoundingClientRect().top < innerHeight) continue; // never hide what is already on screen
    n.classList.add('reveal');
    seen.observe(n);
  }
}
