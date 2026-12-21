import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeDiff, evaluateRule } from '../src/diff/index.js';
import { extractContent, extractPriceFromText } from '../src/extractor/index.js';

describe('Extractor', () => {
  it('extracts price, currency, and stock from Schema.org JSON-LD', () => {
    const html = `
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Product",
              "name": "Mechanical Keyboard",
              "offers": {
                "@type": "Offer",
                "price": "149.50",
                "priceCurrency": "SGD",
                "availability": "https://schema.org/InStock"
              }
            }
          </script>
        </head>
        <body><h1>Mechanical Keyboard</h1><p>Tactile switches</p></body>
      </html>
    `;

    const data = extractContent({ html, mode: 'price_stock' });
    assert.equal(data.price, 149.5);
    assert.equal(data.currency, 'SGD');
    assert.equal(data.stockStatus, 'in_stock');
    assert.ok(data.text.includes('Mechanical Keyboard'));
  });

  it('extracts scoped CSS selector content and detects out-of-stock', () => {
    const html = `
      <html>
        <body>
          <header>Promo banner $999.00 In Stock</header>
          <section id="pro-plan">
            <h2>Pro Plan</h2>
            <div class="price">€79,50 / month</div>
            <span class="status">Currently Unavailable</span>
          </section>
        </body>
      </html>
    `;

    const data = extractContent({
      html,
      mode: 'css_selector',
      selector: '#pro-plan',
    });
    assert.equal(data.price, 79.5);
    assert.equal(data.currency, 'EUR');
    assert.equal(data.stockStatus, 'out_of_stock');
    assert.ok(data.text.includes('Pro Plan'));
    assert.ok(!data.text.includes('Promo banner'));
  });

  it('parses multi-currency regex prices cleanly', () => {
    assert.deepEqual(extractPriceFromText('Now only $99.00 per seat'), {
      price: 99,
      currency: 'USD',
    });
    assert.deepEqual(extractPriceFromText('Price: £1,299.99'), {
      price: 1299.99,
      currency: 'GBP',
    });
    assert.deepEqual(extractPriceFromText('Total: ¥12,800'), {
      price: 12800,
      currency: 'JPY',
    });
    assert.deepEqual(extractPriceFromText('SGD 249.00'), {
      price: 249,
      currency: 'SGD',
    });
  });
});

describe('Diff Engine & Rule Evaluator', () => {
  it('computes unified diff hunks and human-readable price drop summary', () => {
    const diff = computeDiff({
      previousText: 'Pro Plan\n$99.00 / month\nUnlimited seats',
      currentText: 'Pro Plan\n$79.00 / month\nUnlimited seats',
      previousPrice: 99,
      currentPrice: 79,
      previousCurrency: 'USD',
      currentCurrency: 'USD',
      previousStock: 'in_stock',
      currentStock: 'in_stock',
    });

    assert.equal(diff.hasChanges, true);
    assert.ok(diff.summary.includes('Price dropped from $99.00 to $79.00 (-20.2%)'));
    assert.equal(diff.payload.addedLines, 1);
    assert.equal(diff.payload.removedLines, 1);
    assert.equal(diff.payload.hunks.length, 1);
    assert.equal(diff.payload.priceChange?.percent, -20.2);
  });

  it('evaluates all 5 alert rules accurately', () => {
    // 1. price_drop_pct
    assert.equal(
      evaluateRule({
        ruleType: 'price_drop_pct',
        ruleValue: '15',
        hasChanges: true,
        previousPrice: 100,
        currentPrice: 80,
        previousCurrency: 'USD',
        currentCurrency: 'USD',
        previousStock: 'in_stock',
        currentStock: 'in_stock',
        previousText: '$100',
        currentText: '$80',
      }).matched,
      true
    );

    assert.equal(
      evaluateRule({
        ruleType: 'price_drop_pct',
        ruleValue: '25',
        hasChanges: true,
        previousPrice: 100,
        currentPrice: 80,
        previousCurrency: 'USD',
        currentCurrency: 'USD',
        previousStock: 'in_stock',
        currentStock: 'in_stock',
        previousText: '$100',
        currentText: '$80',
      }).matched,
      false
    );

    // 2. price_below
    assert.equal(
      evaluateRule({
        ruleType: 'price_below',
        ruleValue: '79.99',
        hasChanges: true,
        previousPrice: 99,
        currentPrice: 79,
        previousCurrency: 'USD',
        currentCurrency: 'USD',
        previousStock: 'in_stock',
        currentStock: 'in_stock',
        previousText: '$99',
        currentText: '$79',
      }).matched,
      true
    );

    // 3. back_in_stock
    assert.equal(
      evaluateRule({
        ruleType: 'back_in_stock',
        ruleValue: null,
        hasChanges: true,
        previousPrice: 79,
        currentPrice: 79,
        previousCurrency: 'USD',
        currentCurrency: 'USD',
        previousStock: 'out_of_stock',
        currentStock: 'in_stock',
        previousText: 'Out of stock',
        currentText: 'In stock',
      }).matched,
      true
    );

    // 4. keyword_match
    assert.equal(
      evaluateRule({
        ruleType: 'keyword_match',
        ruleValue: 'Enterprise, Annual Discount',
        hasChanges: true,
        previousPrice: null,
        currentPrice: null,
        previousCurrency: null,
        currentCurrency: null,
        previousStock: 'unknown',
        currentStock: 'unknown',
        previousText: 'Standard plan details',
        currentText: 'Standard plan details\nNew Annual Discount available!',
      }).matched,
      true
    );

    // 5. any_change
    assert.equal(
      evaluateRule({
        ruleType: 'any_change',
        ruleValue: null,
        hasChanges: false,
        previousPrice: 50,
        currentPrice: 50,
        previousCurrency: 'USD',
        currentCurrency: 'USD',
        previousStock: 'in_stock',
        currentStock: 'in_stock',
        previousText: 'Same',
        currentText: 'Same',
      }).matched,
      false
    );
  });
});
