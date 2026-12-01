// Ekstraktor fallback untuk toko umum via scanning DOM dan metadata terstruktur
const {
  extractMetadataRows,
  extractProductPairsFromJson,
} = require("./metadata-extractor");

function evaluateDomProducts({ defaultSelector, hostname, pathname }) {
  const priceRegex =
    /(?:(?:Rp\.?|IDR|USD|US\$|\$|RM)\s*\d[\d.,]*\s*[kK]?|\d[\d.,]*\s*(?:Rp\.?|IDR))/gi;
  const priceTestRegex =
    /(?:(?:Rp\.?|IDR|USD|US\$|\$|RM)\s*\d[\d.,]*\s*[kK]?|\d[\d.,]*\s*(?:Rp\.?|IDR))/i;
  function bersihkanTeks(str) {
    if (!str) return "";
    return str.replace(/\s+/g, " ").trim();
  }
  const clean = bersihkanTeks;

  const results = [];
  const seen = new Set();
  let selectorValid = true;

  const noisePattern =
    /^(?:potongan penuh|hemat|biaya admin|harga awal|total bayar|gimcashback|memakai|kirim pesanan|10% s\.d\.|4\.9|min\.?$)/i;
  const paymentNoise =
    /(?:cashback|ewallet|mbanking|transfer bank|tranfer bank|gerai ritel|alfamart|saldo reseller|qris|qr kode|\bva\b|linkaja|shopeepay|gopay|ovo\b)/i;
  const recommendationNoise =
    /(?:arena of valor|call of duty|free fire max|speed drifters|\bundawn\b)/i;

  const isGiftCardOrRoblox =
    pathname.includes("roblox") ||
    pathname.includes("gift-card") ||
    /roblox|gift[_-]?cards?/i.test(pathname);

  const pushRow = (product, harga) => {
    let cleanProduct = clean(product);
    let cleanHarga = clean(harga);
    if (!cleanProduct || !cleanHarga || cleanProduct.length > 200) return;

    // Normalisasi format postfix angka di depan Rp (seperti 41983 Rp)
    if (/\s*(?:Rp\.?|IDR)$/i.test(cleanHarga.trim())) {
      const rawNum = cleanHarga.replace(/[^\d]/g, "");
      if (rawNum && Number(rawNum) > 0) {
        cleanHarga = `Rp ${Number(rawNum).toLocaleString("id-ID")}`;
      }
    }

    // Normalisasi format ringkas ribuan seperti Rp 1K menjadi Rp 1.000
    if (/[kK]$/i.test(cleanHarga.trim())) {
      const rawNum = cleanHarga.replace(/[^\d.]/g, "");
      const parsed = parseFloat(rawNum) * 1000;
      if (!isNaN(parsed) && parsed > 0) {
        cleanHarga = `Rp ${Math.round(parsed).toLocaleString("id-ID")}`;
      }
    }

    const digits = cleanHarga.replace(/[^\d]/g, "");
    if (!digits || Number(digits) <= 0) return;
    if (
      noisePattern.test(cleanProduct) ||
      paymentNoise.test(cleanProduct) ||
      recommendationNoise.test(cleanProduct)
    )
      return;

    if (/roblox/i.test(pathname) || isGiftCardOrRoblox) {
      if (/^(?:IDR|USD|\$)\s*[\d.]+/i.test(cleanProduct)) {
        cleanProduct = `Roblox ${cleanProduct}`;
      }
    }

    const key = `${cleanProduct.toLowerCase()}|${cleanHarga.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ Produk: cleanProduct, Harga: cleanHarga });
  };

  const productSelector =
    defaultSelector ||
    '.pDRoot, .mobapay-recharge-item, [class*="recharge-item"], [class*="product-card"], .SKU_type, [class*="sku"], [class*="SKU"], [class*="product-item"], .form-check-label-rounded-lg, [class*="group/variant"], .sku-card, .highlighted-sku-card, .denom-container > button, .main-info, div[class*="cursor-pointer"], .g-content-flex-wrap > div, .g-content-relative';

  let productCards = [];
  try {
    productCards = Array.from(document.querySelectorAll(productSelector));
  } catch {
    productCards = [];
  }
  productCards = productCards.filter((card) => {
    const parentClass = String(card.parentElement?.className || "");
    if (
      parentClass.includes("sku-list") ||
      parentClass.includes("highlighted-skus__list")
    ) {
      return false;
    }
    if (card.querySelector('.sku-card, [class*="group/variant"]')) {
      return false;
    }
    return true;
  });

  for (const card of productCards) {
    const text = clean(card.innerText);
    const prices = text.match(priceRegex);
    if (!prices || !prices.length) continue;

    const discEl = card.querySelector('.discounted-price, [class*="discounted-price"], .discount-price, [class*="discount-price"]');
    const discPriceRaw = clean(discEl?.innerText);
    let genericDiscountedPrice = null;
    if (discPriceRaw) {
      if (/(?:Rp|IDR|\$)/i.test(discPriceRaw)) {
        genericDiscountedPrice = discPriceRaw;
      } else {
        genericDiscountedPrice = `Rp ${discPriceRaw}`;
      }
    }

    const rpMatch = prices.find((hargaItem) => /^Rp\.?\s*\d/i.test(hargaItem));
    const effectivePrice = genericDiscountedPrice || rpMatch || prices[0];

    let name = text;
    const struckEls = Array.from(card.querySelectorAll("del, s, [class*='line-through']"));
    for (const elemenCoret of struckEls) {
      name = name.replace(clean(elemenCoret.innerText), "");
    }
    if (discPriceRaw && discPriceRaw !== effectivePrice) {
      name = name.replace(discPriceRaw, "");
    }
    if (effectivePrice) {
      name = name.replace(effectivePrice, "");
    }

    // Bersihkan teks badge promo, diskon, dan teks umum dari nama produk
    name = name
      .replace(/-?\d+\s*%/gi, "") // contoh: "-10%"
      .replace(/\d+\s*\/\s*\d+\s*purchased/gi, "") // contoh: "5/10 purchased"
      .replace(/\s*-?\s*\(limited\)/gi, "") // contoh: "(limited)"
      .replace(/\b(?:disc|diskon|promo)\b\s*\d*%?/gi, "") // contoh: "diskon 10%"
      .replace(/\b(?:dari|best seller|rewards?)\b/gi, "")
      .replace(/\s*\+\s*(?:coins?|points?|poin|cashback|rewards?|saldo|kupon)\b/gi, "")
      .replace(
        /\b(?:beli|buy|pilih|select|hemat|bonus|peman mencapai batas)\b/gi,
        "",
      )
      .replace(/^[\[\]\(\)\s-]+/, "")
      .replace(/\s+/g, " ")
      .trim();

    // Jika nama produk memiliki angka kembar berulang (contoh: "50 50"), buang angka kedua
    if (/^(\d[\d.,]*)\s+\d[\d.,]*$/.test(name)) {
      name = name.replace(/\s+\d[\d.,]*$/, "").trim();
    }

    const isPaymentMethod =
      /^(?:dana|gopay|ovo|linkaja|shopeepay|astrapay|qris|bca|bri|bni|cimb|mandiri|alfamart|indomaret|virtual account|transfer bank|kartu debit|kartu kredit|perbankan online|sms & seluler|otc non-bank)$/i.test(
        name,
      );
    const isStreamingBundle = /\b(?:iqiyi|wetv|vidio|viu|netflix|spotify)\b/i.test(name);

    if (name && !isPaymentMethod && !isStreamingBundle) {
      pushRow(name, effectivePrice);
    }
  }

  if (!results.length) {
    let elements = [];
    try {
      elements = Array.from(document.querySelectorAll(defaultSelector));
    } catch {
      selectorValid = false;
    }
    for (const element of elements) {
      const text = clean(element.innerText);
      if (!text || text.length > 180) continue;

      const prices = text.match(priceRegex);
      if (!prices || !prices.length) continue;

      const harga = prices[0];
      let produk = text;
      for (const hargaItem of prices) {
        produk = produk.replace(hargaItem, "");
      }
      produk = produk
        .replace(/-\d+\s*%/gi, "")
        .replace(/\d+\s*%\s*off/gi, "")
        .replace(/(?:beli|buy|pilih|select|diskon|promo)/gi, "")
        .trim();
      pushRow(produk, harga);
    }
  }

  if (!selectorValid) {
    throw new Error("Selector kartu produk tidak valid.");
  }

  if (!results.length) {
    // Sibling Clustering: Deteksi kontainer dengan elemen bersaudara berulang berdasarkan skor relevansi produk
    const paymentNamePattern =
      /^(?:dana|gopay|ovo|linkaja|shopeepay|astrapay|qris|bca|bri|bni|cimb|mandiri|alfamart|indomaret|virtual account|transfer bank|kartu debit|kartu kredit)/i;
    const paymentKeywordPattern =
      /\b(?:qris|virtual account|ewallet|e-wallet|transfer bank|alfamart|indomaret|gopay|shopeepay|ovo|linkaja)\b/i;
    const productSignalPattern =
      /(?:diamond|\bdm\b|berlian|robux|\brbx\b|r\$|roblox|pass|pack|bundle|member|voucher|gift\s*card|twilight|starlight|weekly|monthly|\b\d[\d.,]*\s*(?:\+\s*\d[\d.,]*)?\b)/i;

    const priceNodes = Array.from(document.querySelectorAll("body *")).filter((el) => {
      return el.children.length === 0 && priceTestRegex.test(el.innerText || "");
    });
    const candidateContainers = new Set();
    for (const node of priceNodes) {
      let el = node.parentElement;
      while (el && el !== document.body) {
        if (el.parentElement) {
          candidateContainers.add(el.parentElement);
        }
        el = el.parentElement;
      }
    }

    let bestCluster = [];
    let bestScore = -Infinity;
    for (const container of candidateContainers) {
      const childrenWithPrice = Array.from(container.children).filter((child) => {
        if (child.offsetParent === null) return false;
        const childText = clean(child.innerText);
        return Boolean(childText && childText.length <= 220 && priceTestRegex.test(childText));
      });
      if (childrenWithPrice.length < 3) continue;

      let paymentHits = 0;
      let recHits = 0;
      let productHits = 0;
      for (const child of childrenWithPrice) {
        const childText = clean(child.innerText);
        if (
          paymentNoise.test(childText) ||
          paymentNamePattern.test(childText) ||
          paymentKeywordPattern.test(childText)
        ) {
          paymentHits += 1;
        } else if (recommendationNoise.test(childText)) {
          recHits += 1;
        } else if (productSignalPattern.test(childText)) {
          productHits += 1;
        }
      }

      if (paymentHits >= childrenWithPrice.length / 2 || productHits === 0) continue;

      const score = productHits * 3 + childrenWithPrice.length - paymentHits * 5 - recHits * 4;
      if (score > bestScore || (score === bestScore && childrenWithPrice.length > bestCluster.length)) {
        bestScore = score;
        bestCluster = childrenWithPrice;
      }
    }

    for (const card of bestCluster) {
      const rawText = clean(card.innerText);
      if (!rawText || rawText.length > 220) continue;

      // Hapus harga coret sebelum memilih harga aktif bila harga non-coret masih ada
      let activeText = rawText;
      const struckEls = Array.from(card.querySelectorAll("del, s, [class*='line-through']"));
      if (struckEls.length > 0) {
        let strippedText = rawText;
        for (const elemenCoret of struckEls) {
          const teksCoret = clean(elemenCoret.innerText);
          if (teksCoret) strippedText = clean(strippedText.replace(teksCoret, " "));
        }
        if (priceTestRegex.test(strippedText)) {
          activeText = strippedText;
        }
      }

      const prices = activeText.match(priceRegex);
      if (!prices || !prices.length) continue;
      const harga = prices[prices.length - 1] || prices[0];
      let produk = activeText.replace(harga, "");
      const discMatch = activeText.match(/-\d+\s*%|\d+\s*%\s*off|diskon:\s*\d+(?:\.\d+)?%/i);
      if (discMatch) {
        produk = produk.replace(discMatch[0], "");
      }
      produk = produk
        .replace(/\b(?:beli|buy|pilih|select|diskon|promo|instant delivery)\b/gi, "")
        .replace(/^[\[\]\(\)\s-]+/, "")
        .replace(/\s+/g, " ")
        .trim();
      pushRow(produk, harga);
    }
  }

  if (!results.length) {
    // Fallback generik untuk daftar nominal di dalam <select>/<option>
    const selectElements = Array.from(document.querySelectorAll("select")).filter(
      (sel) => sel.offsetParent !== null,
    );
    for (const selectEl of selectElements) {
      const matchedPairs = [];
      for (const opt of Array.from(selectEl.options || [])) {
        const optText = clean(opt.textContent);
        if (!optText || optText.length > 180 || !priceTestRegex.test(optText)) continue;
        const prices = optText.match(priceRegex);
        if (!prices || !prices.length) continue;
        const harga = prices[prices.length - 1];
        const produk = clean(
          optText
            .replace(harga, "")
            .replace(/^[\s\-–:|]+|[\s\-–:|]+$/g, ""),
        );
        if (produk && harga) {
          matchedPairs.push({ produk, harga });
        }
      }
      if (matchedPairs.length >= 3) {
        for (const pair of matchedPairs) {
          pushRow(pair.produk, pair.harga);
        }
        break;
      }
    }
  }

  if (!results.length) {
    // Fallback generik untuk daftar harga berbentuk tabel <table>/<tr>
    const tableElements = Array.from(document.querySelectorAll("table")).filter(
      (tbl) => tbl.offsetParent !== null,
    );
    for (const tableEl of tableElements) {
      const matchedPairs = [];
      for (const row of Array.from(tableEl.querySelectorAll("tr"))) {
        const cells = Array.from(row.querySelectorAll("td"));
        if (cells.length < 2) continue;

        let harga = "";
        let produk = "";
        for (const cell of cells) {
          const cellText = clean(cell.innerText);
          if (!cellText) continue;
          if (!harga && priceTestRegex.test(cellText)) {
            const prices = cellText.match(priceRegex);
            if (prices && prices.length > 0) {
              harga = prices[prices.length - 1];
              continue;
            }
          }
          if (!produk && !priceTestRegex.test(cellText) && cellText.length <= 120) {
            produk = cellText;
          }
        }
        if (produk && harga) {
          matchedPairs.push({ produk, harga });
        }
      }
      if (matchedPairs.length >= 3) {
        for (const pair of matchedPairs) {
          pushRow(pair.produk, pair.harga);
        }
        break;
      }
    }
  }

  if (!results.length) {
    const linePriceRegex =
      /^(?:Rp\.?|IDR|USD|US\$|\$|RM)\s*\d[\d.,]*\s*[kK]?$/i;
    const semuaBarisTeks = (document.body.innerText || "").split("\n");
    const lines = [];
    for (const barisTeks of semuaBarisTeks) {
      const teksBersih = clean(barisTeks);
      if (teksBersih) {
        lines.push(teksBersih);
      }
    }

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];

      if (linePriceRegex.test(line)) {
        let produkCandidate = "";

        for (let prev = i - 1; prev >= Math.max(0, i - 4); prev -= 1) {
          const textAbove = lines[prev];
          if (
            linePriceRegex.test(textAbove) ||
            /^(?:-?\d+%?|%|\+\d+)$/.test(textAbove)
          )
            continue;
          if (textAbove.length < 120) {
            produkCandidate = textAbove;
            break;
          }
        }

        if (produkCandidate) pushRow(produkCandidate, line);
      }
    }
  }

  // Hapus produk duplikat yang namanya lebih panjang jika sudah ada nama lebih pendek dengan harga sama persis
  const hasilUnik = [];
  for (let i = 0; i < results.length; i += 1) {
    const row = results[i];
    let adaDuplikatLebihPendek = false;

    for (let j = 0; j < results.length; j += 1) {
      if (i === j) continue;
      const other = results[j];
      const hargaSama = row.Harga === other.Harga;
      const otherLebihPendek = other.Produk.length < row.Produk.length;
      const mengandungNama = row.Produk.toLowerCase().includes(other.Produk.toLowerCase());

      if (hargaSama && otherLebihPendek && mengandungNama) {
        adaDuplikatLebihPendek = true;
        break;
      }
    }

    if (!adaDuplikatLebihPendek) {
      hasilUnik.push(row);
    }
  }

  return hasilUnik;
}

function scoreSiblingClusterTexts(texts) {
  if (!Array.isArray(texts) || texts.length < 3) return -1;
  const paymentNoise =
    /(?:cashback|ewallet|mbanking|transfer bank|tranfer bank|gerai ritel|alfamart|indomaret|saldo reseller|qris|qr kode|\bva\b|linkaja|shopeepay|gopay|ovo\b)/i;
  const recommendationNoise =
    /(?:arena of valor|call of duty|free fire max|speed drifters|\bundawn\b)/i;
  const paymentNamePattern =
    /^(?:dana|gopay|ovo|linkaja|shopeepay|astrapay|qris|bca|bri|bni|cimb|mandiri|alfamart|indomaret|virtual account|transfer bank|kartu debit|kartu kredit)/i;
  const paymentKeywordPattern =
    /\b(?:qris|virtual account|ewallet|e-wallet|transfer bank|alfamart|indomaret|gopay|shopeepay|ovo|linkaja)\b/i;
  const productSignalPattern =
    /(?:diamond|\bdm\b|berlian|robux|\brbx\b|r\$|roblox|pass|pack|bundle|member|voucher|gift\s*card|twilight|starlight|weekly|monthly|\b\d[\d.,]*\s*(?:\+\s*\d[\d.,]*)?\b)/i;

  let paymentHits = 0;
  let recHits = 0;
  let productHits = 0;
  let validCount = 0;

  for (const rawText of texts) {
    const childText = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!childText || childText.length > 220) continue;
    validCount += 1;

    if (
      paymentNoise.test(childText) ||
      paymentNamePattern.test(childText) ||
      paymentKeywordPattern.test(childText)
    ) {
      paymentHits += 1;
    } else if (recommendationNoise.test(childText)) {
      recHits += 1;
    } else if (productSignalPattern.test(childText)) {
      productHits += 1;
    }
  }

  if (validCount < 3 || paymentHits >= validCount / 2 || productHits === 0) {
    return -1;
  }

  return productHits * 3 + validCount - paymentHits * 5 - recHits * 4;
}

function inferGameIdFromUrl(url) {
  const pathname = String(url?.pathname || "").toLowerCase();
  if (/roblox|robux/i.test(pathname)) return "roblox";
  if (/mobile[\s_-]*legends|mlbb/i.test(pathname)) return "mobile-legends";
  if (/free[\s_-]*fire|\bff\b/i.test(pathname)) return "free-fire";
  return null;
}

function scoreInternalGameLink(candidateHref, candidateText, currentUrl, gameId) {
  if (!candidateHref || !currentUrl || !gameId) return 0;

  let targetUrl;
  let originUrl;
  try {
    originUrl = currentUrl instanceof URL ? currentUrl : new URL(String(currentUrl));
    targetUrl = new URL(String(candidateHref), originUrl.href);
  } catch {
    return 0;
  }

  if (!/^https?:$/i.test(targetUrl.protocol)) return 0;

  const currentHost = originUrl.hostname.replace(/^www\./, "").toLowerCase();
  const targetHost = targetUrl.hostname.replace(/^www\./, "").toLowerCase();
  if (currentHost !== targetHost) return 0;

  const normalizePath = (p) => String(p || "/").toLowerCase().replace(/\/+$/, "") || "/";
  const originPath = normalizePath(originUrl.pathname);
  const targetPath = normalizePath(targetUrl.pathname);

  if (targetPath === "/" || targetPath === originPath) return 0;

  const editorialOrUtility =
    /\/(?:blog|blogs|news|artikel|article|promo|event|faq|help|support|login|masuk|register|daftar|cart|keranjang|checkout|about|tentang|contact|kontak|terms|privacy|cara|panduan|history|riwayat|cek-transaksi|track|joki|akun|account)\b/i;
  if (editorialOrUtility.test(targetPath)) return 0;

  const textLower = String(candidateText || "").replace(/\s+/g, " ").trim().toLowerCase();
  const lastSegment = targetPath.split("/").filter(Boolean).pop() || "";

  let score = 0;
  if (gameId === "roblox") {
    if (!/(?:roblox|robux)/i.test(targetPath) && !/(?:roblox|robux)/i.test(textLower)) {
      return 0;
    }
    if (/\/(?:roblox|robux)/i.test(targetPath)) score += 50;
    if (/^(?:roblox|robux|beli-robux|top-up-roblox|topup-roblox)$/.test(lastSegment)) score += 20;
    if (/(?:via-username|via-login|fish-it|gamepass|private-server)/i.test(targetPath)) score -= 25;
    if (/gift-?card/i.test(targetPath)) score -= 10;
  } else if (gameId === "mobile-legends") {
    if (!/(?:mobile[\s_-]*legends|mlbb)/i.test(targetPath) && !/(?:mobile[\s_-]*legends|mlbb)/i.test(textLower)) {
      return 0;
    }
    if (/\/(?:mobile[\s_-]*legends|mlbb)/i.test(targetPath)) score += 50;
    if (/^(?:mobile-legends|mobile-legends-bang-bang|mlbb|top-up-mobile-legends|top-up-mlbb)$/.test(lastSegment)) {
      score += 20;
    }
    if (/(?:joki|akun|skin|magic-chess)/i.test(targetPath)) score -= 25;
  } else if (gameId === "free-fire") {
    if (!/(?:free[\s_-]*fire|\bff\b)/i.test(targetPath) && !/(?:free[\s_-]*fire|\bff\b)/i.test(textLower)) {
      return 0;
    }
    if (/\/(?:free[\s_-]*fire|\bff\b)/i.test(targetPath)) score += 50;
    if (/^(?:free-fire|garena-free-fire|ff|top-up-free-fire|top-up-ff)$/.test(lastSegment)) {
      score += 20;
    }
    if (/(?:free-fire-max|ff-max)/i.test(targetPath)) score -= 15;
    if (/(?:joki|akun|skin)/i.test(targetPath)) score -= 25;
  } else {
    return 0;
  }

  // Sedikit prioritaskan path yang lebih ringkas & kanonis
  score += Math.max(0, 20 - targetPath.length / 2);
  return score;
}

async function extractGenericRows(page, url, selector, options = {}) {
  // 1. Ekstraksi metadata terstruktur: Schema.org (JSON-LD) & state SPA
  const metadataRows = await extractMetadataRows(page);
  if (metadataRows && metadataRows.length >= 3) {
    return metadataRows;
  }

  const categoryTabSelector = [
    '[role="tab"]',
    '.swiper-slide button',
    '.listproduct-categorybar button',
    '[class*="categorybar"] button',
    '[class*="category-bar"] button',
    '[class*="product-category"] button',
    '[class*="tab-item"]',
    '.nav-tabs button',
    '.nav-pills button',
    '[class*="tab_content"] button',
    '[class*="category"] button',
    '[class*="tab"] button',
  ].join(", ");

  const categoryTabs = page
    .locator(categoryTabSelector)
    .filter({
      hasNotText: /(?:Rp\.?|IDR|\$)\s*\d/i,
    })
    .filter({
      hasNotText:
        /^(?:login|masuk|daftar|beli|bayar|checkout|cari|search|cart|keranjang|kontak|faq|panduan|cara|pesanan|region)$/i,
    })
    .filter({
      hasNotText:
        /(?:metode|tersedia|ewallet|qris|bank|transfer|payment|pembayaran|gerai|alfamart|indomaret)/i,
    });
  const tabCount = await categoryTabs.count();

  if (tabCount > 1) {
    const genericRows = [];
    const seenKeys = new Set();
    for (let i = 0; i < tabCount; i += 1) {
      const tab = categoryTabs.nth(i);
      await tab.click({ force: true }).catch(() => {});
      await page.waitForTimeout(400);
      const tabRows = await page.evaluate(evaluateDomProducts, {
        defaultSelector: selector,
        hostname: url.hostname,
        pathname: url.pathname,
      });
      for (const row of tabRows) {
        const key = `${row.Produk.toLowerCase()}|${row.Harga.toLowerCase()}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          genericRows.push(row);
        }
      }
    }
    if (genericRows.length > 0) {
      return genericRows;
    }
  }

  const universalCategoryTabs = [
    "Diamonds",
    "Diamond",
    "Robux",
    "Roblox - Instant",
    "Roblox Gift Card",
    "Roblox Global Instan",
  ];
  let tabCollectedRows = [];
  for (const tabName of universalCategoryTabs) {
    let tabEl = page.getByRole("button", { name: tabName, exact: true }).first();
    if ((await tabEl.count()) === 0) {
      tabEl = page.getByText(tabName, { exact: true }).first();
    }
    if (await tabEl.count()) {
      // Hindari klik tautan navigasi atau artikel blog (contoh: tag blog "Robux")
      const isNavLink = await tabEl.evaluate((el) => Boolean(el.closest("a[href]"))).catch(() => false);
      if (isNavLink) continue;

      await tabEl.click({ force: true }).catch(() => {});
      await page.waitForTimeout(1_200);
      const tabRows = await page.evaluate(evaluateDomProducts, {
        defaultSelector: selector,
        hostname: url.hostname,
        pathname: url.pathname,
      });
      if (tabRows && tabRows.length > 0) {
        tabCollectedRows.push(...tabRows);
      }
    }
  }

  let rows = [];
  if (tabCollectedRows.length > 0) {
    const seen = new Set();
    for (const row of tabCollectedRows) {
      const key = `${String(row.Produk).toLowerCase()}|${String(row.Harga).toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        rows.push(row);
      }
    }
  } else {
    rows = await page.evaluate(evaluateDomProducts, {
      defaultSelector: selector,
      hostname: url.hostname,
      pathname: url.pathname,
    });
  }

  // Fallback dinamis: jika halaman awal (mis. beranda locale /id-id) tidak punya produk, ikuti 1 tautan game internal terbaik
  if (rows.length === 0 && !options._followedGameLink) {
    const resolvedGameId = options.gameId || inferGameIdFromUrl(url);
    if (resolvedGameId) {
      const candidateLinks = await page
        .evaluate(() => {
          return Array.from(document.querySelectorAll("a[href]")).map((a) => ({
            href: a.href,
            text: (a.innerText || a.textContent || "").replace(/\s+/g, " ").trim(),
          }));
        })
        .catch(() => []);

      let bestLink = null;
      let bestScore = 0;
      for (const candidate of candidateLinks) {
        const linkScore = scoreInternalGameLink(candidate.href, candidate.text, url, resolvedGameId);
        if (linkScore > bestScore) {
          bestScore = linkScore;
          bestLink = candidate.href;
        }
      }

      if (bestLink) {
        console.log(
          `[Generic Fallback] Halaman awal tanpa produk (${url.href}). Mengikuti tautan game internal: ${bestLink}`,
        );
        try {
          await page.goto(bestLink, { waitUntil: "domcontentloaded", timeout: 30_000 });
          await page
            .waitForFunction(
              () => /(?:Rp\.?|IDR|USD|\$)\s*\d/i.test(document.body?.innerText || ""),
              null,
              { timeout: 10_000, polling: 300 },
            )
            .catch(() => {});
          await page.waitForTimeout(1_000);
          return await extractGenericRows(page, new URL(page.url()), selector, {
            ...options,
            gameId: resolvedGameId,
            _followedGameLink: true,
          });
        } catch {}
      }
    }
  }

  return rows;
}

module.exports = {
  extractGenericRows,
  extractProductPairsFromJson,
  scoreInternalGameLink,
  scoreSiblingClusterTexts,
};
