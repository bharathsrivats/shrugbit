// An Indian mobile number written without +91 is identity, also after a name or word that ends in one of the reference
// labels (audit AUDF1-4, 2026-11-26). The phone rule in src/context/silo.ts skips a ten-digit number after PNR, ARN, UTR,
// ref, order, ticket, booking, txn, transaction, ID or "no", because those are payment and booking references. The labels
// had no word boundary, so "David: ", "Sid ", "Ingrid ", "Bruno: " and "Madrid " (ending in "id" or "no") let a phone
// number pass as "other", and bare "no" also skipped "Mobile no 98...". The fix only narrows the skip, so it can only hold
// more; the reference lines below must still not be read as phones.
import { describe, it, expect } from 'vitest';
import { detectRanges } from '../src/context/silo.js';

const phone = (t: string) => detectRanges(t).some(d => d.reason === 'phone number' && d.silo === 'identity');

describe('Indian phone numbers after a word that ends in a reference label', () => {
  it('are identity after names and words ending in "id" or "no", and after a phone word with "no"', () => {
    const lines = [
      'David: 9876543210', 'Sid 9876543210', 'Ingrid 98765 43210', 'Bruno: 9876543210', 'Madrid 9876543210',
      'Mobile no 9876543210', 'Mobile No.: 9876543210', 'mob.no 9876543210', 'Ph no: 98765-43210', 'WhatsApp no 07987654321',
      'Contact no - 9876543210', 'call David on 9876543210', 'Plumber (Sid) 9876543210',
      // An accented Latin letter (precomposed or as a combining accent) is a letter too.
      'Brunó: 9876543210', 'Davíd: 9876543210', 'Brunó: 9876543210',
    ];
    expect(lines.filter(t => !phone(t))).toEqual([]);
  });

  it('are still skipped after a whole reference label, in Latin script or glued to Japanese or Chinese, as before', () => {
    const refs = [
      'PNR 9876543210', 'PNR: 9876543210', 'pnr9876543210', 'UTR 9876543210', 'ARN: 9876543210', 'Ref. 9876543210', 'ref no 9876543210',
      'Order no: 9876543210', 'order 9876543210', 'booking id 9876543210', 'Booking ID: 9876543210', 'ticket #9876543210',
      'txn 9876543210', 'Transaction ID - 9876543210', 'ID 9876543210', 'no. 9876543210', 'Invoice no 9876543210',
      '注文ID 9876543210', '予約no: 9876543210', '(id: 9876543210)',
    ];
    expect(refs.filter(t => phone(t))).toEqual([]);
  });

  it('are still skipped after a compound label written with a capital straight after a small letter, as before (OrderID, BookingNo, TxnID)', () => {
    const compounds = ['OrderID 9876543210', 'OrderId: 9876543210', 'OrderNo: 9876543210', 'BookingID: 9876543210', 'BookingRef 9876543210', 'BookingNo 9876543210',
      'TxnID: 9876543210', 'TransactionID 9876543210', 'InvoiceNo 9876543210', 'CustomerID 9876543210', 'TrackingID 9876543210', 'eTicket 9876543210', 'PolicyNo 9876543210'];
    expect(compounds.filter(t => phone(t))).toEqual([]);
  });

  it('are held when the glue before the label is a digit, an accented letter, a capital, a small-letter label, or a phone word', () => {
    const held = ['1ID 9876543210', '9No 9876543210', 'éID 9876543210', 'ÉID 9876543210', 'Davíd 9876543210', 'Bruno\u0301 9876543210', 'ORDERID 9876543210', 'UPIRef 9876543210',
      'orderid 9876543210', 'Orderid 9876543210', 'MobileNo 9876543210', 'PhoneNo: 9876543210', 'mob.No 9876543210', '_ID 9876543210'];
    expect(held.filter(t => !phone(t))).toEqual([]);
  });
});
