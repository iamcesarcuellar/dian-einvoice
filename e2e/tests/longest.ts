// The longest values the API accepts, which the layout check puts in the API's responses in place of the demo's, before
// they reach the page (layout.spec.ts). Every text a person wrote and every amount and quantity of a response becomes as
// long as the rule that limits it lets it be: the demo's own value, lengthened up to that rule. Nothing else changes:
// identifiers, states, dates, document numbers, and the codes and names of the DIAN's tables stay as the API gives them, and
// so does a value the demo leaves empty. Nothing is created or changed in the database.
//
// The rules, in backend/app/Modules (and backend/app/Rules):
// - Identity/Http/Requests/CompanyRules.php: a company's name max:120, legal_name max:200, phone max:30, address max:200.
// - Identity/Http/Requests/RegisterRequest.php and UpdateProfileRequest.php: a user's name max:120.
// - Catalog/Http/Requests/ContactRequest.php: a contact's legal_name and trade_name max:200, phone max:30, address max:200.
//   A document, a payment and the receivables name the customer by that legal name (customer_name).
// - Catalog/Http/Requests/ItemRequest.php: an item's name max:200 and description max:2000.
// - Catalog/Http/Requests/RateRequest.php: a tax's or a withholding's name max:100, also as a document's line or
//   withholding froze it. A document's tax subtotal takes its name from the DIAN's table of taxes.
// - Billing/Http/Requests/DocumentRequest.php: a document's notes max:2000, a note's reason_text max:5000, a line's
//   description max:500.
// - Payments/Http/Requests/RecordPaymentRequest.php: a payment's reference max:100 and notes max:2000.
// - Payments/Http/Requests/VoidPaymentRequest.php: the reason a payment was voided max:500.
// - Developers/Http/Requests/ApiKeyRequest.php: an API key's name max:100.
// - Developers/Http/Requests/WebhookSubscriptionRequest.php: a webhook's url max:2048 and description max:255.
// - Email addresses: 'email' and max:255 in CompanyRules.php, RegisterRequest.php, ContactRequest.php,
//   StoreTeamInvitationRequest.php and Delivery/Http/Requests/DeliverRequest.php. Laravel's email rule (the RFC
//   validation of egulias/email-validator) only warns of an address longer than 254 characters, or of more than 64
//   characters before the @: a user's or an invitation's address takes 255 characters. Rules/DeliverableEmail.php, which
//   a company's, a contact's and a Send again's address also pass, applies PHP's FILTER_VALIDATE_EMAIL: at most 254
//   characters, 64 of them before the @. So each address here has 64 characters before the @, which every rule takes,
//   and 254 characters in all, or 255 for a user or an invitation. Each label of the domain has at most 62 letters, which
//   both validators take.
// - Amounts: every amount of the API is a decimal string with two decimals, stored in a decimal(18, 2) column, and
//   RecordPaymentRequest.php takes a payment's amount with DecimalString(16, 2): the largest is 9999999999999999.99.
// - Quantities and unit prices: DecimalString(12, 6) in DocumentRequest.php and ItemRequest.php: 999999999999.999999.

/** A phrase: the demo's words, then invented ones, with a long word inside. No name of a company or a person. */
const PHRASE =
  'Lorem ipsum dolor sit amet Loremipsumdolorsitametconsectetur consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua '

/** A word: the same invented words, without spaces. */
const WORD = 'loremipsumdolorsitametconsecteturadipiscingelitseddoeiusmodtemporincididuntutlaboreetdoloremagnaaliqua'

/** Text the check finds in every long phrase, word, address and link, in any case. */
export const LONG_TEXT = 'lorem'

/**
 * A long amount or quantity as the web app writes it: twelve nines or more in groups of three, or the whole pesos the
 * dashboard rounds the largest amount to. No number of the demo data is either.
 */
export const LONG_NUMBER = String.raw`9{1,3}(?:\.999){3,}|10(?:\.000){5}`

const MONEY = '9999999999999999.99'
const QUANTITY = '999999999999.999999'
const EMAIL_LENGTH = 254
const USER_EMAIL_LENGTH = 255
const LOCAL_PART_LENGTH = 64
// FILTER_VALIDATE_EMAIL takes 63 characters in a label; the validator of Laravel's email rule (egulias/email-validator)
// counts the dot before each label after the first, so it takes 62 there.
const LABEL_LENGTH = 62

/** Repeats a text until it has at least the length given. */
function repeat(text: string, length: number): string {
  return text.repeat(Math.ceil(length / text.length))
}

/** A phrase of exactly max characters that starts with the demo's value; its last character is not a space. */
function phrase(max: number): (value: string) => string {
  return (value) => {
    const long = `${value} ${repeat(PHRASE, max)}`.slice(0, max)

    return long.endsWith(' ') ? `${long.slice(0, -1)}a` : long
  }
}

/** One word of exactly max characters: the demo's value without its spaces, then letters, or digits for a phone. */
function word(max: number, filler = WORD): (value: string) => string {
  return (value) => `${value.replace(/\s+/g, '')}${repeat(filler, max)}`.slice(0, max)
}

/** A link of exactly max characters: the demo's link, then path segments of letters. */
function link(max: number): (value: string) => string {
  return (value) => {
    const long = `${value.replace(/\/+$/, '')}/${repeat(`${WORD}/`, max)}`.slice(0, max)

    return long.endsWith('/') ? `${long.slice(0, -1)}a` : long
  }
}

/**
 * An address as long as the API takes, 254 characters unless another length is given: the demo's name before the @,
 * lengthened to 64 characters, and its domain after labels of letters of at most 62 characters each.
 */
function email(value: string, length = EMAIL_LENGTH): string {
  const at = value.lastIndexOf('@')
  const name = at > 0 ? value.slice(0, at) : 'synthetic'
  const domain = at > 0 ? value.slice(at + 1) : 'example.com'
  const local = `${name}.${repeat(WORD, LOCAL_PART_LENGTH)}`.slice(0, LOCAL_PART_LENGTH)
  // The labels before the demo's domain, with their dots: what is left of the address's length.
  const room = length - LOCAL_PART_LENGTH - 1 - domain.length - 1
  const count = Math.ceil((room + 1) / (LABEL_LENGTH + 1))
  const letters = room - (count - 1)
  const sizes = Array.from({ length: count }, (_, index) => Math.min(LABEL_LENGTH, letters - LABEL_LENGTH * index))

  // Each label has a letter at least: the last one takes one from the first when the division leaves it none.
  if ((sizes.at(-1) ?? 1) < 1) {
    sizes[0] = (sizes[0] ?? LABEL_LENGTH) - 1
    sizes[sizes.length - 1] = 1
  }

  return `${local}@${sizes.map((size) => WORD.slice(0, size)).join('.')}.${domain}`
}

/** A user's, a team member's or an invitation's address, which passes Laravel's email rule only. */
function userEmail(value: string): string {
  return email(value, USER_EMAIL_LENGTH)
}

type Stretch = (value: string) => string

const COMPANY_NAME = phrase(120)
const USER_NAME = phrase(120)
const LEGAL_NAME = phrase(200)
const TRADE_NAME = phrase(200)
const ITEM_NAME = phrase(200)
const ITEM_DESCRIPTION = phrase(2000)
const RATE_NAME = phrase(100)
const API_KEY_NAME = phrase(100)
const LINE_DESCRIPTION = phrase(500)
const NOTES = phrase(2000)
const REASON_TEXT = phrase(5000)
const VOID_REASON = phrase(500)
const ADDRESS = phrase(200)
const WEBHOOK_DESCRIPTION = phrase(255)
const PHONE = word(30, '0123456789')
const REFERENCE = word(100)
const WEBHOOK_URL = link(2048)

/** Texts that keep their key's meaning wherever they are. */
const TEXTS: Readonly<Record<string, Stretch>> = {
  legal_name: LEGAL_NAME,
  trade_name: TRADE_NAME,
  customer_name: LEGAL_NAME,
  phone: PHONE,
  address: ADDRESS,
  notes: NOTES,
  reason_text: REASON_TEXT,
  reference: REFERENCE,
  void_reason: VOID_REASON,
  tax_name: RATE_NAME,
  customer_email: email,
  recipient: email,
  previous_recipient: email,
}

/** The rule of a name, from the object that holds it; none for the names of the DIAN's tables. */
function name(holder: Record<string, unknown>, parent: string | undefined): Stretch | undefined {
  switch (true) {
    // A municipality, a department, a code of the reference lists or a concept of a note; and a document's tax
    // subtotal, which the DIAN's table of taxes names.
    case 'department_code' in holder || 'official_name' in holder || 'taxable_amount' in holder:
      return undefined
    // A company, or the copy of it a document froze, or the company of an invitation.
    case 'identification_number' in holder || parent === 'company':
      return COMPANY_NAME
    // A tax or a withholding, or the copy of it a document froze.
    case 'dian_code' in holder:
      return RATE_NAME
    case 'visible_id' in holder || holder.type === 'api_key':
      return API_KEY_NAME
    // An item, an item of a line, or an item the search found.
    case 'code' in holder:
      return ITEM_NAME
    // A customer of the dashboard, by its legal name.
    case 'contact_id' in holder:
      return LEGAL_NAME
    // A user: the one signed in, a member of the team, who acted, created, invited or voided.
    default:
      return USER_NAME
  }
}

/** The rule of a description: an item's, a line's or a webhook's; none for the descriptions the API writes itself. */
function description(holder: Record<string, unknown>): Stretch | undefined {
  if ('unit_price' in holder && 'code' in holder) {
    return ITEM_DESCRIPTION
  }

  if ('position' in holder) {
    return LINE_DESCRIPTION
  }

  return 'events' in holder && 'url' in holder ? WEBHOOK_DESCRIPTION : undefined
}

/** The rule of a text by its key and the object that holds it, and by its parent's key. */
function textRule(key: string, holder: Record<string, unknown>, parent: string | undefined): Stretch | undefined {
  switch (key) {
    case 'name':
      return name(holder, parent)
    case 'description':
      return description(holder)
    // A company's or a contact's address, which FILTER_VALIDATE_EMAIL also takes; or a user's, a team member's or an
    // invitation's, which Laravel's email rule alone takes.
    case 'email':
      return !('legal_name' in holder) && ('role' in holder || 'companies' in holder) ? userEmail : email
    // A webhook's link, as its subscription, an attempt and a delivery's request give it; not the links of the local
    // tools, such as the mailbox and the webhook receiver.
    case 'url':
      return 'events' in holder || ('attempt' in holder && 'outcome' in holder) || parent === 'request' ? WEBHOOK_URL : undefined
    // The reason a payment was voided, on its timeline; the reasons of the electronic chain are the API's.
    case 'reason':
      return 'invoices' in holder ? VOID_REASON : undefined
    // An entry of the dashboard's activity: the address of a delivery, or the reason a payment was voided.
    case 'detail':
      if (holder.source === 'payment' && holder.type === 'voided') {
        return VOID_REASON
      }

      return holder.type === 'delivered' || holder.type === 'delivery_requested' ? email : undefined
    default:
      return TEXTS[key]
  }
}

/** The long value of one entry of an object, or undefined to leave it as it is. */
function longValue(key: string, value: string, holder: Record<string, unknown>, parent: string | undefined): string | undefined {
  if ((key === 'quantity' || key === 'unit_price') && /^\d+(?:\.\d+)?$/.test(value)) {
    return QUANTITY
  }

  if (/^-?\d+\.\d{2}$/.test(value)) {
    return `${value.startsWith('-') ? '-' : ''}${MONEY}`
  }

  return textRule(key, holder, parent)?.(value)
}

/** A response of the API with the longest values in place of the demo's. */
export function stretch(value: unknown, parent?: string): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => stretch(entry, parent))
  }

  if (value === null || typeof value !== 'object') {
    return value
  }

  const holder = value as Record<string, unknown>

  return Object.fromEntries(
    Object.entries(holder).map(([key, entry]) => [key, typeof entry === 'string' ? (longValue(key, entry, holder, parent) ?? entry) : stretch(entry, key)]),
  )
}

/** The responses of the API that hold no value a person wrote: the DIAN's tables. */
export function untouched(path: string): boolean {
  return path.startsWith('/api/v1/reference')
}
