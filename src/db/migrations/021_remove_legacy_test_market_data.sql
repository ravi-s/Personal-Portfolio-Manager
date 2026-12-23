-- Remove the three legacy, manually-created equity test securities and their
-- exchange listings/prices. These records have no ISIN and were used only as
-- local test data; they are not market-data truth.
--
-- Preserve any security and listing that has become referenced by financial
-- or portfolio records. Its untrusted test price is still removed so it cannot
-- be used for valuation; the retained security/listing requires manual review.

DELETE FROM market_prices
WHERE listing_id IN (
    SELECT l.id
    FROM listings l
    JOIN securities s ON s.id = l.security_id
    WHERE s.isin IS NULL
      AND s.name IN (
          'Infosys Limited',
          'Reliance Industries Limited',
          'Tata Consultancy Services Limited'
      )
);

DELETE FROM listings
WHERE security_id IN (
    SELECT s.id
    FROM securities s
    WHERE s.isin IS NULL
      AND s.name IN (
          'Infosys Limited',
          'Reliance Industries Limited',
          'Tata Consultancy Services Limited'
      )
      AND NOT EXISTS (SELECT 1 FROM holdings h WHERE h.security_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.security_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM investment_events e WHERE e.security_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM mutual_fund_navs n WHERE n.security_id = s.id)
);

DELETE FROM securities
WHERE isin IS NULL
  AND name IN (
      'Infosys Limited',
      'Reliance Industries Limited',
      'Tata Consultancy Services Limited'
  )
  AND NOT EXISTS (SELECT 1 FROM holdings h WHERE h.security_id = securities.id)
  AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.security_id = securities.id)
  AND NOT EXISTS (SELECT 1 FROM investment_events e WHERE e.security_id = securities.id)
  AND NOT EXISTS (SELECT 1 FROM mutual_fund_navs n WHERE n.security_id = securities.id);
