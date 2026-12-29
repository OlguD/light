// Ana süreç (src/tabcard.ts) çağırır; kartın yüksekliğini döndürür.
let last = 0
async function draw(card) {
  const run = ++last
  for (const k of ['title', 'site', 'note']) {
    const el = document.getElementById(k)
    el.textContent = card[k]
    el.hidden = !card[k]
  }
  const img = document.getElementById('image')
  if (card.image) {
    // decode() görünmeyen sayfada hiç bitmeyebiliyor; yüklenme olayı her zaman gelir
    await new Promise((done) => {
      img.onload = img.onerror = done
      img.src = card.image
    })
  }
  if (run !== last) return 0 // bu arada başka sekmeye geçildi
  img.hidden = !card.image
  return document.getElementById('card').offsetHeight
}
