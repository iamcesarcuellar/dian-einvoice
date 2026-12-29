// scripts/images.sh, the removal of the images this project's earlier builds left behind (make clean-images, make
// nuke, make cloud-clean, and the functions step of scripts/deploy.sh in the local stage), against a stand-in for the
// docker command line that keeps its images in a file: what each action removes, what it keeps (the :latest images, the
// functions image deployed, an image that also carries a reference of something else, every image of another project
// and every public one), Docker refusing an image a container uses, and that it never prunes and never forces.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

// The repository as the container functions mounts it (the Makefile and the scripts, read-only), or the checkout.
const root = process.env.REPOSITORY ?? (existsSync('/workspace/scripts') ? '/workspace' : join(import.meta.dirname, '../../..'))
const script = join(root, 'scripts/images.sh')

// The docker command line, as far as scripts/images.sh uses it. Any other call fails. Node reads --env-file even after
// the script's path unless -- comes first, so a shell script runs it.
const WRAPPER = '#!/bin/sh\nexec node -- "$0.cjs" "$@"\n'
const DOCKER = `const { appendFileSync, readFileSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
appendFileSync(process.env.DOCKER_LOG, JSON.stringify(args) + '\\n')
const state = JSON.parse(readFileSync(process.env.DOCKER_STATE, 'utf8'))
const save = () => writeFileSync(process.env.DOCKER_STATE, JSON.stringify(state))
const print = (lines) => process.stdout.write(lines.map((line) => line + '\\n').join(''))
const fail = (message) => { process.stderr.write(message + '\\n'); process.exit(1) }
const references = (image) => [...image.tags, ...image.digests]
const repository = (reference) => reference.replace(/@.*$/, '').replace(/:[^:/]*$/, '')
const find = (name) => state.images.find((image) => image.id === name || references(image).includes(name))
const human = (bytes) => (bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + 'GB' : (bytes / 1e6).toFixed(1) + 'MB')
const filters = args.flatMap((arg, index) => (args[index - 1] === '--filter' ? [arg] : []))
const format = args.includes('--format') ? args[args.indexOf('--format') + 1] : ''
const short = (image) => image.id.slice(7, 19)
const call = args.filter((arg) => !arg.startsWith('-') && !arg.includes('{{') && !filters.includes(arg)).slice(0, 2).join(' ')

if (args.some((arg) => arg === '-f' || arg === '--force' || arg === 'prune')) fail('refused: ' + args.join(' '))

if (args[0] === 'compose' && args.includes('config')) {
  if (state.compose === null) fail('couldn\\'t find env file: backend/.env')
  print(state.compose)
} else if (args[0] === 'compose' && args.includes('ps')) {
  print([])
} else if (call === 'image ls' && filters.includes('dangling=true')) {
  const labels = filters.filter((filter) => filter.startsWith('label=')).map((filter) => filter.slice('label='.length).split('='))
  print(state.images.filter((image) => image.tags.length === 0 && labels.every(([key, value]) => image.labels?.[key] === value)).map((image) => image.id))
} else if (call === 'image ls') {
  // Without --all, Docker 29 leaves out an image that has a digest but no tag.
  print(state.images.filter((image) => args.includes('--all') || image.tags.length > 0 || image.digests.length === 0).flatMap((image) => {
    const names = [...new Set(references(image).map(repository))]
    return (names.length > 0 ? names : ['<none>']).map((name) => image.id + ' ' + name)
  }))
} else if (call === 'image inspect') {
  const names = args.slice(2).filter((arg) => arg !== '--format' && arg !== format)
  const found = names.map(find)
  if (format.includes('com.docker.compose.service')) {
    if (found.some((image) => image === undefined || !image.labels)) fail('template parsing error: map has no entry for key "Labels"')
    print(found.map((image) => image.id + ' ' + (image.labels['com.docker.compose.service'] ?? '')))
  } else if (format.includes('.Created')) {
    print(found.filter(Boolean).map((image) => image.id + ' ' + image.created + image.tags.map((tag) => ' tag=' + tag).join('') + image.digests.map((digest) => ' digest=' + digest).join('')))
  } else if (format === '') {
    print(found.filter(Boolean).map(() => '[{}]'))
  } else {
    fail('unexpected format: ' + format)
  }
  if (found.includes(undefined)) fail('Error: No such image: ' + names[found.indexOf(undefined)])
} else if (call === 'system df' && args.includes('-v')) {
  print(state.images.map((image) => image.id + ' ' + human(image.unique)))
} else if (call === 'system df') {
  print(['Images ' + human(state.images.reduce((total, image) => total + image.unique, state.others)), 'Local Volumes 1.00GB'])
} else if (call === 'image rm' && args.length === 3) {
  const name = args[2]
  const image = find(name)
  if (image === undefined) fail('Error response from daemon: No such image: ' + name)
  const last = references(image).length <= 1
  if (last && image.inUse) fail('Error response from daemon: conflict: unable to remove repository reference "' + name + '" (must force) - container 0123456789ab is using its referenced image ' + short(image))
  if (!references(image).includes(name) && !last) fail('Error response from daemon: conflict: unable to delete ' + short(image) + ' (must be forced) - image is referenced in multiple repositories')
  image.tags = image.tags.filter((tag) => tag !== name)
  image.digests = image.digests.filter((digest) => digest !== name)
  if (references(image).length === 0) state.images = state.images.filter((other) => other !== image)
  save()
  print([state.images.includes(image) ? 'Untagged: ' + name : 'Deleted: ' + image.id])
} else {
  fail('unexpected: docker ' + args.join(' '))
}
`

const PUSHED = 'localhost:8604/000000000000/us-east-1/dian-einvoice-local-functions'
const NEW = `sha256:${'a'.repeat(64)}`
const OLD = `sha256:${'b'.repeat(64)}`
const OLDER = `sha256:${'c'.repeat(64)}`
const compose = (service, project = 'dian-einvoice') => ({ 'com.docker.compose.project': project, 'com.docker.compose.service': service })

/** The images of the machine: this project's, another project's and public ones; sizes in multiples of 10 MB. */
function machine() {
  const image = (number, created, fields) => ({ id: `sha256:${String(number).padStart(2, '0').repeat(32)}`, created: `${created}T10:00:00Z`, tags: [], digests: [], labels: null, inUse: false, unique: 10e6, ...fields })

  return {
    api: image(1, '2026-12-01', { tags: ['dian-einvoice-api:latest'], labels: compose('api'), unique: 300e6 }),
    lambda: image(2, '2026-12-10', { tags: ['dian-einvoice-lambda:latest', `${PUSHED}:2222`], digests: [`${PUSHED}@${NEW}`], labels: compose('lambda'), unique: 120e6 }),
    previous: image(3, '2026-12-09', { tags: [`${PUSHED}:3333`], digests: [`${PUSHED}@${OLD}`], labels: compose('lambda'), unique: 120e6 }),
    // What the emulator pulls back from its registry to run an image Docker no longer has: untagged, by digest.
    pulled: image(4, '2026-12-08', { digests: [`${PUSHED}@${OLDER}`], unique: 120e6 }),
    tagged: image(5, '2026-11-20', { tags: ['dian-einvoice-lambda:dev'], labels: { 'com.amazonaws.lambda.platform.version': 'sbxv2only' }, unique: 110e6 }),
    cdk: image(6, '2026-11-24', { labels: compose('cdk'), unique: 250e6 }),
    simulator: image(7, '2026-11-24', { labels: compose('simulator-dev'), unique: 50e6 }),
    used: image(8, '2026-11-25', { tags: ['dian-einvoice-web:previous'], labels: compose('web'), inUse: true, unique: 40e6 }),
    shared: image(9, '2026-11-25', { tags: ['dian-einvoice-api:copy', 'someone/else:1'], labels: compose('api'), unique: 30e6 }),
    another: image(10, '2026-11-25', { tags: ['another-project-web:latest'], labels: compose('web', 'another-project'), unique: 70e6 }),
    anotherUntagged: image(11, '2026-11-25', { labels: compose('api', 'another-project'), unique: 80e6 }),
    public: image(12, '2026-11-25', { tags: ['nginx:1.31.9-alpine-slim'], unique: 20e6 }),
    lookalike: image(13, '2026-11-25', { tags: ['localhost:8610/dian-einvoice-local-functions:1', `${PUSHED}-copy:1`], unique: 60e6 }),
  }
}

// Every call each run below made to the stand-in.
const calls = []

/**
 * Runs scripts/images.sh against the stand-in, in a folder of its own that holds infra/functions/.image. With compose
 * null, docker compose fails as it does without backend/.env. more: images the machine holds besides its own.
 */
function run(action, image, compose = ['dian-einvoice-api', 'dian-einvoice-cdk:latest', 'dian-einvoice-lambda:latest', 'dian-einvoice-simulator-dev', 'dian-einvoice-web', 'mysql:8.4', 'nginx:1.31.10-alpine-slim'], more = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'images-'))
  const bin = join(folder, 'bin')
  const images = { ...machine(), ...more }
  mkdirSync(bin)
  mkdirSync(join(folder, 'infra/functions'), { recursive: true })
  writeFileSync(join(bin, 'docker'), WRAPPER)
  writeFileSync(join(bin, 'docker.cjs'), DOCKER)
  chmodSync(join(bin, 'docker'), 0o755)
  writeFileSync(join(folder, 'infra/functions/.image'), `000000000000.dkr.ecr.us-east-1.amazonaws.com/dian-einvoice-local-functions@${NEW}\n`)
  writeFileSync(join(folder, 'state.json'), JSON.stringify({
    compose,
    others: 40e9,
    images: Object.values(images),
  }))
  writeFileSync(join(folder, 'calls.log'), '')

  const result = spawnSync('sh', [script, action, ...(image === undefined ? [] : [image])], {
    cwd: folder,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DOCKER_STATE: join(folder, 'state.json'), DOCKER_LOG: join(folder, 'calls.log') },
  })
  const left = JSON.parse(readFileSync(join(folder, 'state.json'), 'utf8')).images
  const made = readFileSync(join(folder, 'calls.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  calls.push(...made)

  return {
    ...result,
    removals: made.filter((call) => call[0] === 'image' && call[1] === 'rm').map((call) => call[2]),
    /** The names of the images left, as machine() calls them. */
    left: Object.keys(images).filter((name) => left.some((image) => image.id === images[name].id)),
    /** The references an image still carries. */
    references: (name) => left.filter((image) => image.id === images[name].id).flatMap((image) => [...image.tags, ...image.digests]),
    images,
  }
}

const UNTOUCHED = ['shared', 'another', 'anotherUntagged', 'public', 'lookalike']

describe('scripts/images.sh', () => {
  it('lists what make clean-images removes, with each size, and removes nothing', () => {
    const result = run('list')

    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.removals, [])
    assert.equal(result.left.length, 13)
    for (const name of [`${PUSHED}:3333`, `${PUSHED}@${OLDER}`, 'dian-einvoice-lambda:dev', 'untagged, built for cdk', 'untagged, built for simulator-dev', 'dian-einvoice-web:previous']) {
      assert.ok(result.stdout.includes(name), `lists ${name}:\n${result.stdout}`)
    }
    assert.match(result.stdout, /^ +250\.0MB {2}2026-11-24 {2}060606060606 {2}untagged, built for cdk$/m)
    assert.match(result.stdout, /^6 images, 690\.0MB of their own\.$/m)
    assert.match(result.stdout, /^It keeps the 2 :latest images, and the functions image deployed, sha256:aaaaaaaaaaaa\.$/m)
    assert.match(result.stdout, /^It keeps dian-einvoice-api:copy: it also carries a reference of something else\.$/m)
    for (const name of ['dian-einvoice-api:latest', 'dian-einvoice-lambda:latest', `${PUSHED}:2222`, 'another-project', 'nginx', 'localhost:8610', `${PUSHED}-copy`]) {
      assert.ok(!result.stdout.includes(name), `does not list ${name}:\n${result.stdout}`)
    }
  })

  it('removes them, keeps an image a container uses and says so, and says how much it freed', () => {
    const result = run('remove')

    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.left, ['api', 'lambda', 'used', ...UNTOUCHED])
    assert.deepEqual(result.references('lambda'), result.images.lambda.tags.concat(result.images.lambda.digests))
    assert.deepEqual(result.references('shared'), result.images.shared.tags)
    assert.match(result.stdout, /^Kept dian-einvoice-web:previous: Error response from daemon: conflict: unable to remove repository reference "dian-einvoice-web:previous" \(must force\) - container 0123456789ab is using its referenced image 080808080808$/m)
    assert.match(result.stdout, /^Removed 5 images, and kept 1 that Docker refused to remove\. Freed 650\.0MB: Docker's images took 41\.37GB before, and take 40\.72GB now\.$/m)
    assert.ok(result.removals.every((name) => ![...UNTOUCHED, 'api', 'lambda'].some((kept) => [result.images[kept].id, ...result.images[kept].tags, ...result.images[kept].digests].includes(name))), result.removals.join('\n'))
  })

  it('after a deployment, removes only the functions images the emulated cloud no longer runs and what cloud-up built before', () => {
    const result = run('after-deploy', `000000000000.dkr.ecr.us-east-1.amazonaws.com/dian-einvoice-local-functions@${NEW}`)

    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.left, ['api', 'lambda', 'tagged', 'simulator', 'used', ...UNTOUCHED])
    assert.match(result.stdout, /^Removed 3 images\. Freed 490\.0MB/m)
  })

  it('after a rollback, keeps the earlier image every function runs again', () => {
    const result = run('after-deploy', `000000000000.dkr.ecr.us-east-1.amazonaws.com/dian-einvoice-local-functions@${OLD}`)

    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.left, ['api', 'lambda', 'previous', 'tagged', 'simulator', 'used', ...UNTOUCHED])
    assert.deepEqual(result.references('previous'), result.images.previous.tags.concat(result.images.previous.digests))
  })

  it('for make nuke, removes every image of this project, the :latest ones included, and nothing else', () => {
    const result = run('remove-all')

    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.left, ['used', ...UNTOUCHED])
  })

  it('for make cloud-clean, takes the references to the emulator\'s repository off the image that keeps a name of this project, and deletes no image', () => {
    const mixed = { id: `sha256:${'14'.repeat(32)}`, created: '2026-12-11T10:00:00Z', tags: [`${PUSHED}:4444`, 'someone/else:2'], digests: [], labels: null, inUse: false, unique: 10e6 }
    const result = run('after-clean', undefined, undefined, { mixed })

    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.removals, [`${PUSHED}:2222`, `${PUSHED}@${NEW}`])
    assert.equal(result.left.length, 14)
    assert.deepEqual(result.references('lambda'), ['dian-einvoice-lambda:latest'])
    assert.deepEqual(result.references('previous'), result.images.previous.tags.concat(result.images.previous.digests))
    assert.deepEqual(result.references('pulled'), result.images.pulled.digests)
    assert.deepEqual(result.references('mixed'), mixed.tags)
    assert.deepEqual(result.stdout.trim().split('\n'), [
      `Removed ${PUSHED}:2222.`,
      `Removed ${PUSHED}@${NEW}.`,
      `Kept ${PUSHED}:3333: its image has no other reference. make clean-images removes it.`,
      `Kept ${PUSHED}@${OLD}: its image has no other reference. make clean-images removes it.`,
      `Kept ${PUSHED}@${OLDER}: its image has no other reference. make clean-images removes it.`,
      `Kept ${PUSHED}:4444: its image also carries a reference of something else.`,
    ])
  })

  it('removes nothing, and says so, when docker compose cannot list the images this project builds', () => {
    for (const action of ['list', 'remove', 'after-clean', 'remove-all']) {
      const result = run(action, undefined, null)

      assert.equal(result.status, 1, result.stdout)
      assert.deepEqual(result.removals, [])
      assert.equal(result.left.length, 13)
      assert.doesNotMatch(result.stdout, /No image of this project/)
      assert.match(result.stderr, /^scripts\/images\.sh: docker compose could not list the images this project builds, so it lists and removes none\.$/m)
    }
  })

  it('never prunes and never forces, and asks Docker for nothing else', () => {
    const kinds = new Set(calls.map((call) => call.filter((arg) => !arg.startsWith('-') && !arg.includes('{{') && !arg.includes('=')).slice(0, 2).join(' ')))

    assert.ok(calls.length > 0)

    assert.deepEqual([...kinds].sort(), ['compose backend/.env', 'image inspect', 'image ls', 'image rm', 'system df'])
    assert.ok(calls.every((call) => !call.includes('prune') && !call.includes('-f') && !call.includes('--force')))
    assert.doesNotMatch(readFileSync(script, 'utf8'), /docker [^\n]*(\bprune\b|--force|\s-f\b)/)
  })

  it('is what make clean-images, make nuke and make cloud-clean run, and the functions step of the local stage', () => {
    const makefile = readFileSync(join(root, 'Makefile'), 'utf8')
    const deploy = readFileSync(join(root, 'scripts/deploy.sh'), 'utf8')

    assert.match(makefile, /^clean-images: ## Clean up \| .*\n\t@sh scripts\/images\.sh \$\(if \$\(LIST\),list,remove\)$/m)
    assert.match(makefile, /^nuke: [^\n]*\n(\t[^\n]*\n)*\t@sh scripts\/images\.sh remove-all$/m)
    assert.match(makefile, /^cloud-clean: [^\n]*\n(\t[^\n]*\n)*\t@sh scripts\/images\.sh after-clean$/m)
    assert.match(deploy, /functions \| rollback-image\)\n\s+image="\$\{argument:[^\n]*\n\s+osls_deploy "--param=image=\$image"\n\n\s+if \[ "\$stage" = local \]; then\n(\s+#[^\n]*\n)+\s+sh scripts\/images\.sh after-deploy "\$image"/)
  })
})
