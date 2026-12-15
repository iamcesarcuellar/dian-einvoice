// The load test's product check: after a scenario, with the chain finished, did the product do what the load asked of
// it, once? e2e/load/summary.mjs runs it on what scripts/load/collect.js read through the API and from the simulator,
// the requests the load sent, and the samplers' last lines. It is the product that is checked, not the load:
//
//   - the chain had finished: no document waiting for the DIAN, no outbox event left, an empty queue;
//   - no job failed;
//   - every invoice the setup and the load issued is in the API's list as issued, and every invoice issued ended
//     accepted;
//   - the simulator accepted each of them exactly once, under the CUFE the API shows, and accepted nothing else;
//   - the invoice numbers and the receipt numbers have no repeats and no gaps, and each range continues after its last;
//   - every payment the API answered with 201 is recorded once, no payment is recorded twice or without the load
//     having sent it, and each invoice's paid amount is the sum of the payments recorded for it.
//
// A document the simulator answered with rule 90 (sent again after its acceptance) is a resubmission: it is counted,
// and it is not a failure, because the DIAN keeps the first acceptance.

/** Cents of a decimal string such as "1000.00". */
const cents = (amount) => Math.round(Number(amount) * 100)

const money = (amountInCents) => (amountInCents / 100).toFixed(2)

/** The times each value occurs. */
function counts(values) {
  const result = new Map()

  for (const value of values) {
    result.set(value, (result.get(value) ?? 0) + 1)
  }

  return result
}

/** The problems of a numbering: repeated numbers, numbers missing between the first and the next, and a wrong next. */
function numberingProblems(rows, numbering) {
  const problems = []
  const prefix = numbering?.prefix ?? ''
  const numbers = rows.map((row) => Number(row.number))

  for (const [number, times] of counts(numbers)) {
    if (times > 1) {
      problems.push(`${prefix}${number} is used ${times} times`)
    }
  }

  if (numbering === undefined) {
    return numbers.length === 0 ? problems : [...problems, 'no numbering range for these numbers']
  }

  const present = new Set(numbers)
  const highest = numbers.length === 0 ? numbering.from_number - 1 : Math.max(...numbers)
  const missing = []

  for (let number = numbering.from_number; number <= highest; number++) {
    if (!present.has(number)) {
      missing.push(number)
    }
  }

  if (missing.length > 0) {
    problems.push(`numbers missing in ${prefix}: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ` and ${missing.length - 20} more` : ''}`)
  }

  if (numbering.next_number !== highest + 1) {
    problems.push(`${prefix}'s next number is ${numbering.next_number}, not ${highest + 1}`)
  }

  return problems
}

/**
 * The check. data: { setup, paymentAmount, requests, collected: { invoices, payments, numberings, simulator },
 * database: the database sampler's last line, queue: the queue sampler's last line }.
 */
export function checkProduct({ setup, paymentAmount, requests, collected, database, queue }) {
  const problems = []
  const jobs = queue.ready + queue.delayed + queue.reserved

  if (database.waiting !== 0 || database.outbox !== 0 || jobs !== 0) {
    problems.push(`the chain had not finished: ${database.waiting} documents waiting, ${database.outbox} outbox events, ${jobs} jobs in the queue`)
  }

  if (database.failed_jobs !== 0) {
    problems.push(`${database.failed_jobs} failed job${database.failed_jobs === 1 ? '' : 's'}`)
  }

  // Every invoice the setup and the load issued is listed, as issued; every invoice issued ended accepted.
  const listed = new Map(collected.invoices.map((invoice) => [invoice.id, invoice]))
  const issuedByLoad = requests.filter((line) => line.kind === 'issue' && line.s === 200).map((line) => line.id)

  for (const [who, ids] of [['the setup', setup.pool.map((invoice) => invoice.id)], ['the load', issuedByLoad]]) {
    for (const id of ids) {
      const invoice = listed.get(id)

      if (invoice === undefined) {
        problems.push(`invoice ${id} issued by ${who} is not in the API's list`)
      } else if (invoice.status !== 'issued') {
        problems.push(`invoice ${id} issued by ${who} is listed ${invoice.status}, not issued`)
      }
    }
  }

  const issued = collected.invoices.filter((invoice) => invoice.status === 'issued')

  for (const invoice of issued) {
    const status = invoice.electronic?.status ?? 'without an electronic status'

    if (status !== 'accepted') {
      problems.push(`${invoice.full_number} ended ${status}, not accepted`)
    }
  }

  // The simulator accepted each accepted invoice once, under its CUFE, and nothing the API does not list.
  const acceptedRecords = collected.simulator.filter((record) => record.kind === 'invoice' && record.status === 'accepted')
  const recordsByNumber = new Map()

  for (const record of acceptedRecords) {
    recordsByNumber.set(record.number, [...(recordsByNumber.get(record.number) ?? []), record])
  }

  for (const invoice of issued.filter((row) => row.electronic?.status === 'accepted')) {
    const records = recordsByNumber.get(invoice.full_number) ?? []

    if (records.length !== 1) {
      problems.push(`${invoice.full_number}: the simulator accepted it ${records.length} times`)
    } else if (records[0].cufe !== invoice.cufe) {
      problems.push(`${invoice.full_number}: the simulator accepted another CUFE than the API's`)
    }
  }

  const numbersListed = new Set(issued.map((invoice) => invoice.full_number))

  for (const number of recordsByNumber.keys()) {
    if (!numbersListed.has(number)) {
      problems.push(`the simulator accepted ${number}, which the API does not list`)
    }
  }

  // The numbers of the invoices and of the receipts.
  const numberingOf = (type) => collected.numberings.find((numbering) => numbering.document_type === type)
  problems.push(...numberingProblems(issued, numberingOf('invoice')))
  problems.push(...numberingProblems(collected.payments, numberingOf('payment')))

  // The payments: each one answered 201 recorded once, none recorded twice or not sent by the load.
  const sent = requests.filter((line) => line.kind === 'payment')
  const sentReferences = new Map(sent.map((line) => [line.ref, line]))
  const recorded = counts(collected.payments.map((payment) => payment.reference))

  for (const [reference, times] of recorded) {
    if (!sentReferences.has(reference)) {
      problems.push(`payment ${reference} is recorded, and the load did not send it`)
    } else if (times > 1) {
      problems.push(`payment ${reference} is recorded ${times} times`)
    }
  }

  for (const line of sent) {
    if (line.s === 201 && !recorded.has(line.ref)) {
      problems.push(`payment ${line.ref} was answered 201 and is not recorded`)
    }
  }

  // Each invoice's paid amount is the sum of the payments recorded for it.
  const paidFor = new Map()

  for (const payment of collected.payments) {
    const invoice = sentReferences.get(payment.reference)?.doc

    if (invoice !== undefined) {
      paidFor.set(invoice, (paidFor.get(invoice) ?? 0) + cents(payment.amount ?? paymentAmount))
    }
  }

  for (const invoice of issued) {
    const paid = cents(invoice.paid_amount ?? '0')
    const recordedForIt = paidFor.get(invoice.id) ?? 0

    if (paid !== recordedForIt) {
      problems.push(`invoice ${invoice.id} has ${money(paid)} paid; the payments recorded for it add up to ${money(recordedForIt)}`)
    }
  }

  return {
    passed: problems.length === 0,
    problems,
    figures: {
      invoices_issued: issued.length,
      invoices_accepted: issued.filter((invoice) => invoice.electronic?.status === 'accepted').length,
      drafts: collected.invoices.filter((invoice) => invoice.status === 'draft').length,
      payments_recorded: collected.payments.length,
      resubmissions: collected.simulator.reduce((total, record) => total + Math.max(0, record.submissions - 1), 0),
    },
  }
}
