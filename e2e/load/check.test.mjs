// The load test's product check (check.mjs) on a small run written here: four invoices accepted once each, two of
// them the setup's, and two payments. It passes as written, and each rule fails on the case it exists for: a document
// the load issued that is missing, not listed as issued, not accepted or accepted twice by the simulator, a number
// repeated or skipped, numbers without their range, a failed job, a chain that had not finished, a payment recorded
// twice or not at all, a receipt number repeated or skipped, and a balance that does not match its payments. make
// test-tools runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkProduct } from './check.mjs'

const invoice = (id, number, paid = '0.00') => ({
  id,
  status: 'issued',
  prefix: 'LOAD',
  number,
  full_number: `LOAD${number}`,
  cufe: `cufe-${number}`,
  issued_at: '2026-12-15T15:00:00.000000Z',
  electronic: { status: 'accepted', final: true, run: 1, attempt: 1, responded_at: '2026-12-15T15:00:02.000000Z' },
  paid_amount: paid,
})

const accepted = (number) => ({ cufe: `cufe-${number}`, kind: 'invoice', number: `LOAD${number}`, status: 'accepted', submissions: 1, rules: [] })

/** A clean run: the setup's invoices LOAD1 and LOAD2, the load's LOAD3 and LOAD4, and a payment to each of the first two. */
function run() {
  return {
    setup: { company: { nit: '981234567' }, pool: [{ id: 'P1', contact: 'C1' }, { id: 'P2', contact: 'C2' }] },
    paymentAmount: '1000.00',
    requests: [
      { kind: 'create', s: 201, i: 0, id: 'D3' },
      { kind: 'issue', s: 200, i: 0, id: 'D3' },
      { kind: 'read', s: 200, i: 1 },
      { kind: 'list', s: 200, i: 3 },
      { kind: 'create', s: 201, i: 4, id: 'D4' },
      { kind: 'issue', s: 200, i: 4, id: 'D4' },
      { kind: 'payment', s: 201, i: 6, ref: 'smoke-6', doc: 'P1' },
      { kind: 'payment', s: 201, i: 14, ref: 'smoke-14', doc: 'P2' },
    ],
    collected: {
      invoices: [invoice('D4', 4), invoice('D3', 3), invoice('P2', 2, '1000.00'), invoice('P1', 1, '1000.00')],
      payments: [
        { id: 'Y2', prefix: 'RC', number: 2, full_number: 'RC2', reference: 'smoke-14', amount: '1000.00' },
        { id: 'Y1', prefix: 'RC', number: 1, full_number: 'RC1', reference: 'smoke-6', amount: '1000.00' },
      ],
      numberings: [
        { id: 'N1', document_type: 'invoice', prefix: 'LOAD', from_number: 1, to_number: 99999999, next_number: 5 },
        { id: 'N2', document_type: 'payment', prefix: 'RC', from_number: 1, to_number: 99999999, next_number: 3 },
      ],
      simulator: [accepted(1), accepted(2), accepted(3), accepted(4)],
    },
    database: { waiting: 0, outbox: 0, failed_jobs: 0 },
    queue: { ready: 0, delayed: 0, reserved: 0 },
  }
}

/** The problems of a run changed by one function. */
function problemsOf(change) {
  const data = run()
  change(data)

  return checkProduct(data).problems
}

const matching = (problems, pattern) => problems.filter((problem) => pattern.test(problem))

describe('the product check', () => {
  it('passes a run where every issued invoice was accepted once and every payment recorded once', () => {
    const result = checkProduct(run())

    assert.deepEqual(result.problems, [])
    assert.equal(result.passed, true)
    assert.equal(result.figures.invoices_issued, 4)
    assert.equal(result.figures.invoices_accepted, 4)
    assert.equal(result.figures.payments_recorded, 2)
    assert.equal(result.figures.resubmissions, 0)
  })

  it('fails when an invoice the load issued is missing from the API', () => {
    const problems = problemsOf((data) => {
      data.collected.invoices = data.collected.invoices.filter((row) => row.id !== 'D3')
      data.collected.simulator = data.collected.simulator.filter((record) => record.number !== 'LOAD3')
      data.collected.numberings[0].next_number = 5
    })

    assert.equal(matching(problems, /D3 .*not in the API's list/).length, 1)
  })

  it('fails when an invoice whose issue was answered 200 is not listed as issued, even with no number spent', () => {
    const problems = problemsOf((data) => {
      Object.assign(data.collected.invoices.find((each) => each.id === 'D4'), { status: 'draft', number: null, full_number: null, cufe: null, issued_at: null, electronic: null })
      data.collected.simulator = data.collected.simulator.filter((record) => record.number !== 'LOAD4')
      data.collected.numberings[0].next_number = 4
    })

    assert.deepEqual(problems, ['invoice D4 issued by the load is listed draft, not issued'])
  })

  it('fails when receipts are numbered and no numbering range for them is listed', () => {
    const problems = problemsOf((data) => {
      data.collected.numberings = data.collected.numberings.filter((numbering) => numbering.document_type !== 'payment')
    })

    assert.deepEqual(problems, ['no numbering range for these numbers'])
  })

  it('fails when an invoice of the setup is missing from the API', () => {
    const problems = problemsOf((data) => {
      data.collected.invoices = data.collected.invoices.filter((row) => row.id !== 'P2')
    })

    assert.equal(matching(problems, /P2 .*not in the API's list/).length, 1)
  })

  it('fails when an issued invoice did not end accepted', () => {
    for (const status of ['rejected', 'failed', 'sending']) {
      const problems = problemsOf((data) => {
        data.collected.invoices[0].electronic.status = status
      })

      assert.equal(matching(problems, new RegExp(`LOAD4 ended ${status}`)).length, 1, status)
    }
  })

  it('fails when the simulator holds no accepted record of an invoice, or accepted its number twice', () => {
    const missing = problemsOf((data) => {
      data.collected.simulator = data.collected.simulator.filter((record) => record.number !== 'LOAD3')
    })
    assert.equal(matching(missing, /LOAD3: the simulator accepted it 0 times/).length, 1)

    const twice = problemsOf((data) => {
      data.collected.simulator.push({ ...accepted(3), cufe: 'another-cufe' })
    })
    assert.equal(matching(twice, /LOAD3: the simulator accepted it 2 times/).length, 1)
  })

  it('fails when the simulator accepted a document the API does not list, or under another CUFE', () => {
    const extra = problemsOf((data) => {
      data.collected.simulator.push(accepted(9))
    })
    assert.equal(matching(extra, /LOAD9.*the API does not list/).length, 1)

    const cufe = problemsOf((data) => {
      data.collected.simulator[2] = { ...accepted(3), cufe: 'another-cufe' }
    })
    assert.equal(matching(cufe, /LOAD3: the simulator accepted another CUFE/).length, 1)
  })

  it('counts a document sent again and answered with rule 90 as a resubmission, not a failure', () => {
    const data = run()
    data.collected.simulator[3].submissions = 3
    const result = checkProduct(data)

    assert.deepEqual(result.problems, [])
    assert.equal(result.figures.resubmissions, 2)
  })

  it('fails when an invoice number is used twice', () => {
    const problems = problemsOf((data) => {
      data.collected.invoices[0].number = 3
      data.collected.invoices[0].full_number = 'LOAD3'
    })

    assert.equal(matching(problems, /LOAD3 is used 2 times/).length, 1)
  })

  it('fails when invoice numbers are skipped, or the range does not continue after the last one', () => {
    const skipped = problemsOf((data) => {
      data.collected.invoices[0].number = 6
      data.collected.invoices[0].full_number = 'LOAD6'
      data.collected.numberings[0].next_number = 7
    })
    assert.equal(matching(skipped, /numbers missing in LOAD: 4, 5/).length, 1)

    const next = problemsOf((data) => {
      data.collected.numberings[0].next_number = 6
    })
    assert.equal(matching(next, /LOAD's next number is 6, not 5/).length, 1)
  })

  it('fails when a job failed', () => {
    const problems = problemsOf((data) => {
      data.database.failed_jobs = 2
    })

    assert.equal(matching(problems, /2 failed jobs/).length, 1)
  })

  it('fails when the chain had not finished: documents waiting, outbox events or jobs left', () => {
    for (const [where, field] of [['database', 'waiting'], ['database', 'outbox'], ['queue', 'ready'], ['queue', 'delayed'], ['queue', 'reserved']]) {
      const problems = problemsOf((data) => {
        data[where][field] = 1
      })

      assert.equal(matching(problems, /the chain had not finished/).length, 1, field)
    }
  })

  it('fails when a payment is recorded twice, or answered 201 and not recorded', () => {
    const twice = problemsOf((data) => {
      data.collected.payments.push({ id: 'Y3', prefix: 'RC', number: 3, full_number: 'RC3', reference: 'smoke-6', amount: '1000.00' })
      data.collected.numberings[1].next_number = 4
      data.collected.invoices[3].paid_amount = '2000.00'
    })
    assert.equal(matching(twice, /smoke-6 is recorded 2 times/).length, 1)

    const missing = problemsOf((data) => {
      data.collected.payments = data.collected.payments.filter((payment) => payment.reference !== 'smoke-14')
      data.collected.numberings[1].next_number = 2
      data.collected.invoices[2].paid_amount = '0.00'
    })
    assert.equal(matching(missing, /smoke-14 was answered 201 and is not recorded/).length, 1)
  })

  it('fails when a payment the load did not send is recorded', () => {
    const problems = problemsOf((data) => {
      data.collected.payments.push({ id: 'Y3', prefix: 'RC', number: 3, full_number: 'RC3', reference: 'someone-else', amount: '1000.00' })
      data.collected.numberings[1].next_number = 4
    })

    assert.equal(matching(problems, /someone-else.*the load did not send/).length, 1)
  })

  it('fails when a receipt number is used twice or skipped', () => {
    const twice = problemsOf((data) => {
      data.collected.payments[0].number = 1
      data.collected.payments[0].full_number = 'RC1'
      data.collected.numberings[1].next_number = 2
    })
    assert.equal(matching(twice, /RC1 is used 2 times/).length, 1)

    const skipped = problemsOf((data) => {
      data.collected.payments[0].number = 3
      data.collected.payments[0].full_number = 'RC3'
      data.collected.numberings[1].next_number = 4
    })
    assert.equal(matching(skipped, /numbers missing in RC: 2/).length, 1)
  })

  it('fails when an invoice\'s paid amount differs from the payments recorded for it', () => {
    const problems = problemsOf((data) => {
      data.collected.invoices[3].paid_amount = '2000.00'
    })

    assert.equal(matching(problems, /P1 has 2000.00 paid; the payments recorded for it add up to 1000.00/).length, 1)
  })
})
