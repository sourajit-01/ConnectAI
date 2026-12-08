import { randomUUID } from 'node:crypto'

function createPdf() {
  const contents = 'BT /F1 24 Tf 64 740 Td (Studio North: Brand Guidelines) Tj /F1 12 Tf 0 -42 Td (Version 2.0 - Design Team) Tj 0 -34 Td (Use violet for primary actions and reserve it for high-value choices.) Tj 0 -22 Td (Set body copy in Inter and maintain accessible contrast throughout.) Tj 0 -22 Td (Pair the dark navy canvas with a single soft gradient per surface.) Tj ET'
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Length ' + contents.length + ' >>\nstream\n' + contents + '\nendstream']
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = pdf.length
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'
    return offset
  })
  const xref = pdf.length
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
  return Buffer.from(pdf + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n')
}

export async function seedDemo(db, paired = false) {
  const scope = randomUUID()
  const people = [
    ['Alex Morgan', 'alex', 'Product designer'],
    ['Sarah Chen', 'sarah', 'Design lead'],
    ['James Wilson', 'james', 'Product designer'],
    ['Maya Patel', 'maya', 'Visual designer'],
    ['Daniel Kim', 'daniel', 'Engineer'],
    ['Olivia Davis', 'olivia', 'Product manager'],
    ['Ethan Park', 'ethan', 'Engineer'],
    ['Nina Russo', 'nina', 'Researcher'],
  ].map(([name, avatar, bio]) => {
    const pairedDemo = paired && ['alex', 'sarah'].includes(avatar)
    return { _id: randomUUID(), name, avatar: '/avatars/' + avatar + '.jpg', bio, scope, blocked: [], settings: { theme: 'dark', notifications: true }, template: !pairedDemo && avatar !== 'alex', pairedDemo }
  })
  await db.users.insertMany(people)
  const [alex, sarah, james, maya, daniel, olivia, ethan, nina] = people
  const makeChat = (name, icon, description, members, pinned = false) => ({
    _id: randomUUID(), name, icon, description, type: name ? 'group' : 'direct',
    members: members.map(person => person._id), admins: name ? [alex._id] : [],
    prefs: { [alex._id]: { pinned } }, reads: {},
  })
  const design = makeChat('Design Team', 'design', 'Product design, brand, and creative direction.', [alex, sarah, james, maya, nina], true)
  const marketing = makeChat('Marketing Hub', 'marketing', 'Campaigns, launches, and stories worth sharing.', [alex, olivia, maya])
  const frontend = makeChat('Frontend Devs', 'engineering', 'A space for the engineering team.', [alex, daniel, ethan])
  const now = Date.now()
  let date = new Date(now)
  date.setHours(10, 0, 0, 0)
  if (+date + 34 * 60_000 >= now) date = new Date(now - 37 * 60_000)
  const time = minutes => new Date(date.getTime() + minutes * 60_000)
  const pdf = createPdf()
  const attachmentId = randomUUID()
  await db.media.insertOne({ _id: attachmentId, ownerId: sarah._id, name: 'Brand Guidelines v2.pdf', mime: 'application/pdf', bytes: pdf.length, fixture: pdf.toString('base64') })
  const makeMessage = (chat, author, text, minute, extra = {}) => ({
    _id: randomUUID(), chatId: chat._id, authorId: author._id, text, createdAt: time(minute), reactions: {}, ...extra,
  })
  const samples = [
    makeMessage(design, sarah, 'Hey team! 👋 The brand guidelines are updated with the new color palette and type system. Take a look when you get a chance!', 24),
    makeMessage(design, sarah, '', 24.02, { attachmentId }),
    makeMessage(design, james, 'The new violet tones look great! They feel much more aligned with where we’re taking the product. 🙌', 28, { reactions: { '🙌': [sarah._id, maya._id], '✨': [nina._id] } }),
    makeMessage(design, alex, 'Love the direction! I’ll update the dashboard mockups to match the new palette today.', 31),
    makeMessage(design, maya, 'Perfect! I’ll take care of the onboarding screens. Let’s aim to have everything ready for Friday’s review. ✨', 34),
  ]
  design.reads = { [alex._id]: time(34), [sarah._id]: time(34), [james._id]: time(34) }
  const secondary = [
    [makeChat('', '', '', [alex, sarah], true), sarah, ['The updated mockups are ready 🎉', 'Let me know what you think!'], 22],
    [makeChat('', '', '', [alex, daniel]), daniel, ['Sounds good, let’s sync tomorrow.'], 18],
    [marketing, olivia, ['Has everyone seen the new brief?', 'We can share the first draft today.', 'I shared the campaign brief.'], 12],
    [makeChat('', '', '', [alex, maya]), maya, ['Thanks! I’ll take a look this afternoon.'], 6],
    [frontend, ethan, ['Ethan: PR is ready for review.'], -15],
    [makeChat('', '', '', [alex, olivia]), olivia, ['Love it! See you on Monday.'], -900],
  ]
  const chats = [design]
  for (const [chat, author, texts, minute] of secondary) {
    const incoming = texts.map((text, index) => makeMessage(chat, author, text, minute + index - texts.length + 1))
    chat.reads[alex._id] = time(texts.length === 1 ? minute : minute - 10)
    chats.push(chat)
    samples.push(...incoming)
  }
  for (const chat of chats) chat.updatedAt = samples.filter(msg => msg.chatId === chat._id).at(-1).createdAt
  await db.messages.insertMany(samples)
  await db.chats.insertMany(chats)
  return paired ? [alex, sarah] : alex
}
