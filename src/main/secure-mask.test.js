import { describe, expect, it } from 'vitest';
import { classifyColumn, createMasker, ibanValid, luhnValid } from './secure-mask.js';

describe('secure mask validators', () => {
  it('validates IBAN checksums with mod-97', () => {
    expect(ibanValid('GB82 WEST 1234 5698 7654 32')).toBe(true);
    expect(ibanValid('DE89370400440532013000')).toBe(true);
    expect(ibanValid('GB82 WEST 1234 5698 7654 33')).toBe(false);
    expect(ibanValid('XX00')).toBe(false);
  });

  it('validates card numbers with Luhn', () => {
    expect(luhnValid('4111 1111 1111 1111')).toBe(true);
    expect(luhnValid('5555-5555-5555-4444')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('123')).toBe(false);
  });
});

describe('secure mask text', () => {
  it('masks valid IBANs and leaves invalid ones', () => {
    const m = createMasker();
    expect(m.maskText('to GB82 WEST 1234 5698 7654 32 USD')).toBe('to <IBAN_1…5432> USD');
    expect(m.maskText('iban=DE89370400440532013000;')).toBe('iban=<IBAN_2…3000>;');
    expect(m.maskText('bad GB82WEST12345698765433')).toBe('bad GB82WEST12345698765433');
  });

  it('masks Luhn-valid cards only', () => {
    const m = createMasker();
    expect(m.maskText('pan 4111 1111 1111 1111 ok')).toBe('pan <CARD_1…1111> ok');
    expect(m.maskText('pan 4111111111111112')).toBe('pan 4111111111111112');
  });

  it('masks emails and international phones', () => {
    const m = createMasker();
    expect(m.maskText('mail John.Doe+x@example.co.uk now')).toBe('mail <EMAIL_1> now');
    expect(m.maskText('call +34 612 345 678 at 2026-12-02')).toBe('call <PHONE_1> at 2026-12-02');
    expect(m.maskText('call +34 612 345 678 20261202')).toBe('call <PHONE_1> 20261202');
    expect(m.maskText('+1500.00 EUR')).toBe('+1500.00 EUR');
  });

  it('keeps amounts, currencies, statuses, dates, UUIDs and timestamps', () => {
    const m = createMasker();
    const text = 'tx 550e8400-e29b-41d4-a716-446655440000 amount 1500.00 EUR status SETTLED at 2026-12-02T10:30:00Z ts 1733145600000 merchant Acme Ltd';
    expect(m.maskText(text)).toBe(text);
    const digitsUuid = '12345678-1234-1234-1234-123456789012';
    expect(m.maskText(digitsUuid)).toBe(digitsUuid);
  });

  it('gives the same token to the same real value', () => {
    const m = createMasker();
    const a = m.maskText('a@b.com GB82 WEST 1234 5698 7654 32');
    const b = m.maskText('A@B.COM GB82WEST12345698765432 c@d.com');
    expect(a).toBe('<EMAIL_1> <IBAN_1…5432>');
    expect(b).toBe('<EMAIL_1> <IBAN_1…5432> <EMAIL_2>');
  });
});

describe('secure mask column policy', () => {
  it('classifies personal, free-text and neutral columns', () => {
    expect(classifyColumn('first_name')).toBe('NAME');
    expect(classifyColumn('beneficiaryName')).toBe('NAME');
    expect(classifyColumn('holder')).toBe('NAME');
    expect(classifyColumn('merchant_name')).toBe(null);
    expect(classifyColumn('payer_email')).toBe('EMAIL');
    expect(classifyColumn('msisdn')).toBe('PHONE');
    expect(classifyColumn('iban')).toBe('IBAN');
    expect(classifyColumn('account_number')).toBe('ACCOUNT');
    expect(classifyColumn('bic')).toBe(null);
    expect(classifyColumn('card_number')).toBe('CARD');
    expect(classifyColumn('pan')).toBe('CARD');
    expect(classifyColumn('card_id')).toBe(null);
    expect(classifyColumn('street')).toBe('ADDR');
    expect(classifyColumn('postal_code')).toBe('ADDR');
    expect(classifyColumn('date_of_birth')).toBe('DOB');
    expect(classifyColumn('passport_number')).toBe('ID_DOC');
    expect(classifyColumn('nie')).toBe('ID_DOC');
    expect(classifyColumn('ip_address')).toBe('IP');
    expect(classifyColumn('request_body')).toBe('HIDDEN');
    expect(classifyColumn('metadata')).toBe('HIDDEN');
    expect(classifyColumn('request_id')).toBe(null);
    expect(classifyColumn('amount')).toBe(null);
    expect(classifyColumn('status')).toBe(null);
  });

  it('pseudonymizes personal columns and hides free text', () => {
    const m = createMasker();
    expect(m.maskValue('full_name', 'Jane Roe')).toBe('<NAME_1>');
    expect(m.maskValue('beneficiary_name', 'jane  roe')).toBe('<NAME_1>');
    expect(m.maskValue('city', 'Madrid')).toBe('<ADDR_1>');
    expect(m.maskValue('payload', '{"name":"Jane"}')).toBe('<HIDDEN_TEXT len=15>');
    expect(m.maskValue('description', 'hello')).toBe('<HIDDEN_TEXT len=5>');
    expect(m.maskValue('extra', { a: 1 })).toBe('<HIDDEN_TEXT len=7>');
    expect(m.maskValue('raw_json', '{"x":1}')).toBe('<HIDDEN_TEXT len=7>');
  });

  it('passes neutral columns through value regexes only', () => {
    const m = createMasker();
    expect(m.maskValue('amount', 1500.5)).toBe(1500.5);
    expect(m.maskValue('currency', 'EUR')).toBe('EUR');
    expect(m.maskValue('id', '550e8400-e29b-41d4-a716-446655440000')).toBe('550e8400-e29b-41d4-a716-446655440000');
    expect(m.maskValue('reference', 'pay to a@b.com')).toBe('pay to <EMAIL_1>');
    expect(m.maskValue('status', null)).toBe(null);
  });

  it('keeps boolean results in personal-looking columns', () => {
    const m = createMasker();
    expect(m.maskValue('same_iban', true)).toBe(true);
    expect(m.maskValue('has_email', false)).toBe(false);
    expect(m.maskValue('same_iban', 't')).toBe('t');
    expect(m.maskValue('iban_matches', 'false')).toBe('false');
    expect(m.size()).toBe(0);
  });
});

describe('secure mask rehydrate', () => {
  it('replaces tokens with real values and escapes quotes in SQL mode', () => {
    const m = createMasker();
    m.maskValue('last_name', "O'Brien");
    m.maskText('x@y.com');
    expect(m.rehydrate("WHERE last_name = '<NAME_1>' AND email = '<EMAIL_1>'", { sqlQuote: true }))
      .toBe("WHERE last_name = 'O''Brien' AND email = 'x@y.com'");
    expect(m.rehydrate('<NAME_1>')).toBe("O'Brien");
  });

  it('accepts account tokens with or without the last-4 suffix', () => {
    const m = createMasker();
    expect(m.maskText('GB82WEST12345698765432')).toBe('<IBAN_1…5432>');
    expect(m.rehydrate("iban = '<IBAN_1…5432>'", { sqlQuote: true })).toBe("iban = 'GB82WEST12345698765432'");
    expect(m.rehydrate('<IBAN_1>')).toBe('GB82WEST12345698765432');
    expect(m.maskText('again GB82WEST12345698765432')).toBe('again <IBAN_1…5432>');
  });

  it('lists account tokens found inside hidden free text', () => {
    const m = createMasker();
    const iban = m.maskValue('counterparty_iban', 'GB82 WEST 1234 5698 7654 32');
    expect(m.maskValue('description', 'Payout to gb82west12345698765432 John')).toBe(`<HIDDEN_TEXT len=37> [contains ${iban}]`);
    expect(m.maskValue('description', 'hello')).toBe('<HIDDEN_TEXT len=5>');
  });

  it('rejects unknown tokens', () => {
    const m = createMasker();
    expect(() => m.rehydrate("WHERE iban = '<IBAN_7>'", { sqlQuote: true })).toThrow(/Unknown token <IBAN_7>/);
  });

  it('scrubs rehydrated values from later output', () => {
    const m = createMasker();
    m.maskValue('last_name', "O'Brien");
    m.rehydrate('<NAME_1>', { sqlQuote: true });
    expect(m.maskText("syntax error near 'O''Brien' and O'Brien")).toBe("syntax error near '<NAME_1>' and <NAME_1>");
  });
});
