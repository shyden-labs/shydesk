import type { PieceLanguage } from '../products.ts';

/**
 * What ShyDesk writes to a customer itself, in each language a ticket can keep (shyden-labs/shydesk#363):
 * the notice email, and the TEST sites' reply, which the ticket page shows too. English is Shyden's wording;
 * every other line was read back by Google Cloud Translation, the table on the ticket.
 */
interface CustomerWords {
  /** The one subject every notice carries, naming the product (shyden-labs/shydesk#272). */
  subject: (name: string) => string;
  /** The sender's name, and the email's first line. */
  support: (name: string) => string;
  /** Said before the private link. */
  view: string;
  /** The reply to a ticket from a TEST site (shyden-labs/shydesk#263). */
  testSite: (name: string) => string;
}

const WORDS: Record<'en' | PieceLanguage, CustomerWords> = {
  en: {
    subject: (name) => `Your ${name} support request`,
    support: (name) => `${name} support`,
    view: 'Your support request can be viewed here:',
    testSite: (name) =>
      `Thanks for trying the test version of ${name}. ` +
      'Your message has arrived safely. ' +
      `Requests from the live version of ${name} are always answered first, so messages from the test version have no set reply time and may not always get a reply. ` +
      `Every report still helps make ${name} better.`,
  },
  id: {
    subject: (name) => `Permintaan dukungan ${name} Anda`,
    support: (name) => `Dukungan ${name}`,
    view: 'Permintaan dukungan Anda dapat dilihat di sini:',
    testSite: (name) =>
      `Terima kasih telah mencoba versi pengujian ${name}. ` +
      'Pesan Anda telah berhasil diterima. ' +
      `Permintaan dari versi resmi ${name} selalu dijawab lebih dulu, jadi pesan dari versi pengujian tidak memiliki waktu balasan yang pasti dan mungkin tidak selalu dibalas. ` +
      `Setiap laporan tetap membantu membuat ${name} lebih baik.`,
  },
  th: {
    subject: (name) => `คำขอความช่วยเหลือ ${name} ของคุณ`,
    support: (name) => `ความช่วยเหลือ ${name}`,
    view: 'ดูคำขอความช่วยเหลือของคุณได้ที่นี่:',
    testSite: (name) =>
      `ขอบคุณที่ลองใช้ ${name} เวอร์ชันทดสอบ ` +
      'ข้อความของคุณส่งถึงเรียบร้อยแล้ว ' +
      `คำขอจาก ${name} เวอร์ชันจริงจะได้รับการตอบก่อนเสมอ ดังนั้นข้อความจากเวอร์ชันทดสอบจึงไม่มีกำหนดเวลาตอบที่แน่นอน และอาจไม่ได้รับคำตอบทุกครั้ง ` +
      `ทุกรายงานมีส่วนช่วยให้ ${name} ดียิ่งขึ้น`,
  },
  vi: {
    subject: (name) => `Yêu cầu hỗ trợ ${name} mà bạn đã gửi`,
    support: (name) => `Hỗ trợ ${name}`,
    view: 'Bạn có thể xem yêu cầu hỗ trợ của mình tại đây:',
    testSite: (name) =>
      `Cảm ơn bạn đã dùng thử phiên bản thử nghiệm của ${name}. ` +
      'Tin nhắn của bạn đã được gửi đến an toàn. ' +
      `Yêu cầu từ phiên bản chính thức của ${name} luôn được trả lời trước, nên tin nhắn từ phiên bản thử nghiệm không có thời gian trả lời cố định và có thể không phải lúc nào cũng được trả lời. ` +
      `Mỗi báo cáo vẫn giúp ${name} tốt hơn.`,
  },
  zh: {
    subject: (name) => `您的 ${name} 支持请求`,
    support: (name) => `${name} 支持`,
    view: '您可以在此处查看您的支持请求：',
    testSite: (name) =>
      `感谢您试用 ${name} 的测试版。` +
      '您的消息已安全送达。' +
      `来自 ${name} 正式版的请求始终优先回复，因此来自测试版的消息没有固定的回复时间，也可能不会每条都得到回复。` +
      `每一份报告仍然有助于让 ${name} 变得更好。`,
  },
};

/** The words in `language`; English when the ticket keeps none. */
export const customerWords = (language: PieceLanguage | null | undefined): CustomerWords => WORDS[language ?? 'en'];
