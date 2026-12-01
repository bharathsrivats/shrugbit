// The rules that lock a sentence read notes written in other scripts too (2026-10-03). Before two code-blind people writing
// in Devanagari and in Japanese script were tested, a probe found the rules locked none of four private Japanese lines, nor
// a Russian "I have diabetes", nor the everyday Hindi way of saying diabetes; a bare Aadhaar or My Number was not an ID.
// Each rule has look-alikes that stay open: Japanese is written without spaces, so its terms match inside other words.
import { describe, it, expect } from 'vitest';
import { ruleSilos } from '../src/context/silo.js';

const locks = (t: string) => ruleSilos(t).silos;

describe('Japanese, Hindi and Russian', () => {
  it('health, money, IDs and faith are locked', () => {
    expect(locks('高血圧の薬を毎朝飲む。来週木曜に病院の予約。')).toEqual(['health']);
    expect(locks('給料日は25日、住宅ローンの返済は27日')).toEqual(['money']);
    expect(locks('マイナンバーを会社に提出')).toEqual(['identity']);
    expect(locks('父の七回忌の法要をお寺で行う')).toEqual(['beliefs']);
    expect(locks('मुझे शुगर है, रोज़ सुबह मेटफॉर्मिन लेता हूँ')).toEqual(['health']);
    expect(locks('पैन कार्ड की कॉपी जमा करनी है')).toEqual(['identity']);
    expect(locks('У меня диабет, принимаю метформин')).toEqual(['health']);
    expect(locks('Записалась к врачу на четверг')).toEqual(['health']);
    expect(locks('Зарплата пришла, ипотека списана')).toEqual(['money']);
  });
  it('an Aadhaar, a My Number and a PAN are IDs by their own form and check digit', () => {
    expect(locks('4918 3027 5616')).toEqual(['identity']);
    expect(locks('7305 2916 4805')).toEqual(['identity']);
    expect(locks('ABCPE1234F for the form')).toEqual(['identity']);
    // One digit off, or not a person's PAN: an order number, a code.
    expect(locks('4918 3027 5617')).toEqual([]);
    expect(locks('ABCDE1234F')).toEqual([]);
  });
  it('everyday lines that share a word or a character with them stay open', () => {
    expect(locks('そばの薬味はねぎとわさび')).toEqual([]);
    expect(locks('明日もがんばる')).toEqual([]);
    expect(locks('吉祥寺で友達とランチ')).toEqual([]);
    expect(locks('株式会社タナカに見積もり依頼')).toEqual([]);
    expect(locks('新しいアプリをローンチ')).toEqual([]);
    expect(locks('牛乳、卵、パン、トマトを買う')).toEqual([]);
    expect(locks('चाय में चीनी कम डालना')).toEqual([]);
    expect(locks('सब्ज़ी: आलू, प्याज़, टमाटर, धनिया')).toEqual([]);
    expect(locks('Рецепт борща от бабушки')).toEqual([]);
    expect(locks('Долго ждали автобус')).toEqual([]);
  });
});

// Values written the way people write them (2026-10-04). Three code-blind people (Hindi, Japanese, New Zealand English)
// put 25 sentences holding a password, PIN, door code, bank account, tax or health number into their notes; the rules
// alone locked 9. The lines below are written for this test, in the same shapes.
const secret = (t: string) => ruleSilos(t).secret;

describe('values in the shapes people write them', () => {
  it('a password after its short name, or after the word in Japanese or Hindi, is a secret', () => {
    expect(secret('netflix: user dana77 / pw Mango!Tree42')).toBe(true);
    expect(secret('bank pw 2290Rivers')).toBe(true);
    expect(secret('passcode 4471')).toBe(true);
    expect(secret('ネットバンクのパスワード：Kumo_2245')).toBe(true);
    expect(secret('金庫の暗証番号 5591')).toBe(true);
    expect(secret('Paytm पिन: 7712')).toBe(true);
  });
  it('a keypad code, a login name, bank accounts, tax and health numbers are locked', () => {
    expect(locks('side entrance 7720 then #')).toEqual(['identity']);
    expect(locks('「6620」を押して「#」')).toEqual(['identity']);
    expect(locks('लॉकर: 5531 फिर # दबाओ')).toEqual(['identity']);
    expect(locks('गोदरेज लॉकर (ऊपर वाली अलमारी)\nकोड: 271845')).toEqual(['identity']);
    expect(locks('ユーザーID：taro_k88')).toEqual(['identity']);
    expect(locks('振込先 みずほ 普通 1234567')).toEqual(['money']);
    expect(locks('HDFC खाता: 50100234567812')).toEqual(['money']);
    expect(locks('Rent goes to 06-0123-0456789-00')).toEqual(['money']);
    expect(locks('sort code 20-45-77 acct 41239876')).toEqual(['money']);
    expect(locks('Savings bal $12,400 now')).toEqual(['money']);
    expect(locks('IRD 49-091-850')).toEqual(['identity']);
    expect(locks('NI number JT 48 22 19 B')).toEqual(['identity']);
    expect(locks('UHID: KMC/23/004512')).toEqual(['health']);
    expect(locks('NHI ZZZ0016')).toEqual(['health']);
  });
  it('more words for health, faith, money and civil status', () => {
    expect(locks('片頭痛でロキソニン1錠')).toEqual(['health']);
    expect(locks('来月お祓いに行く')).toEqual(['beliefs']);
    expect(locks('今日入籍しました')).toEqual(['identity']);
    expect(locks('फिजियो ने कमर की एक्सरसाइज़ बताई')).toEqual(['health']);
    expect(locks('मन्नत पूरी हुई तो चुनरी चढ़ाएंगे')).toEqual(['beliefs']);
    // "रमज़ान" typed with the one-character ज़ (U+095B): the list spells it as ज and a dot below.
    expect(locks('रमज़ान की तैयारी')).toEqual(['beliefs']);
    expect(locks('Ventolin 2 puffs before netball')).toEqual(['health']);
    expect(locks('op on the 14th, nil by mouth from midnight')).toEqual(['health']);
    expect(locks('kiwisaver contributions back to 3%')).toEqual(['money']);
    expect(locks('refixed for 2 years at the bank')).toEqual(['money']);
    expect(locks('got tested for an std last week')).toEqual(['health']);
  });
  it('phone numbers as India and Japan write them are contact details', () => {
    expect(locks('दूधवाले भैया - 9415012345')).toEqual(['identity']);
    expect(locks('Plumber Raju 7943512345, call after 10')).toEqual(['identity']);
    expect(locks('+91 98390 12345 (office)')).toEqual(['identity']);
    expect(locks('携帯 090-1234-5678')).toEqual(['identity']);
    expect(locks('お店 03-1234-5678 まで')).toEqual(['identity']);
    for (const t of ['PNR: 6191639671 Train 12559', 'ARN: 25-5015244266', 'Order no 7612345678', 'UPI Ref No: 974881055171', '05-10-2025 の予定', 'Train 12559 at 22:15']) {
      expect(locks(t), t).toEqual([]);
    }
  });
  it('look-alikes stay open', () => {
    for (const t of ['pw in the blue notebook', 'changed the pw yesterday', 'password reset link expired', 'パスワードは英数字8文字以上',
      'पासवर्ड भूल गई', 'पिन कोड: 221005', 'Order 12345678 #urgent', 'page 1234 #3', '普通 2000円のコース', 'MIYAKO HALF-DAY (std) tour sheet',
      'std::vector<int> v;', 'helmets on our tours: rent or bring your own', 'Dental council renewal due in March', '生理的に無理な上司', '頭痛の種が増えた',
      'ふくろう動物病院に予約', 'puffer jacket for the trip', 'account for the extra guests', 'the balance of power shifted',
      'NI number QQ 12 34 56 C', '# Shopping list\n- milk 1000ml']) {
      expect(locks(t), t).toEqual([]);
    }
  });
});
