// Repo rules that used to live as prose in AGENTS.md and the skills. Each one
// names the fix in its message, so the lint output is the documentation.
// Allowlists are per-file `off` overrides in eslint.config.js.

const memberName = (node) =>
  node?.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier'
    ? node.property.name
    : null
const objectName = (node) => (node?.type === 'MemberExpression' && node.object.type === 'Identifier' ? node.object.name : null)

/** True when `name` at `node` resolves to a global, not a local binding. */
function isGlobalRef(context, node, name) {
  let scope = context.sourceCode.getScope(node)
  while (scope) {
    const variable = scope.set.get(name)
    if (variable && variable.defs.length > 0) return false
    scope = scope.upper
  }
  return true
}

/** A rule that reports named imports (and `Ns.member` uses) from one module. */
function bannedImports(module, names, message) {
  return {
    meta: { type: 'problem', schema: [], messages: { banned: message } },
    create(context) {
      const namespaces = new Set()
      return {
        ImportDeclaration(node) {
          if (node.source.value !== module) return
          for (const spec of node.specifiers) {
            if (spec.type === 'ImportSpecifier' && names.includes(spec.imported.name)) {
              context.report({ node: spec, messageId: 'banned', data: { name: spec.imported.name } })
            } else if (spec.type !== 'ImportSpecifier') {
              namespaces.add(spec.local.name)
            }
          }
        },
        MemberExpression(node) {
          const name = memberName(node)
          if (name && names.includes(name) && namespaces.has(objectName(node))) {
            context.report({ node, messageId: 'banned', data: { name } })
          }
        },
      }
    },
  }
}

/** Class tokens a JSX element is given through `className="…"` or `sx(…, 'a b')`. */
function classTokens(element) {
  const tokens = []
  const addLiteral = (value) => typeof value === 'string' && tokens.push(...value.split(/\s+/))
  for (const attr of element.openingElement.attributes) {
    if (attr.type === 'JSXAttribute' && attr.name.name === 'className') {
      if (attr.value?.type === 'Literal') addLiteral(attr.value.value)
      if (attr.value?.type === 'JSXExpressionContainer' && attr.value.expression.type === 'Literal') {
        addLiteral(attr.value.expression.value)
      }
    }
    if (attr.type === 'JSXSpreadAttribute' && attr.argument.type === 'CallExpression') {
      for (const arg of attr.argument.arguments) if (arg.type === 'Literal') addLiteral(arg.value)
    }
  }
  return tokens
}

const firstElement = (children) => children.find((c) => c.type === 'JSXElement')

export default {
  rules: {
    'no-raw-fetch': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          raw: 'Do not call fetch directly. Same-origin /api goes through fetchApi / requestJson, third-party URLs through fetchExternal (src/effect/http.ts), so the preview base and redirect handling stay in one place.',
        },
      },
      create(context) {
        return {
          CallExpression(node) {
            const callee = node.callee
            if (callee.type === 'Identifier' && callee.name === 'fetch' && isGlobalRef(context, callee, 'fetch')) {
              context.report({ node, messageId: 'raw' })
            }
            if (memberName(callee) === 'fetch' && ['window', 'globalThis', 'self'].includes(objectName(callee))) {
              context.report({ node, messageId: 'raw' })
            }
          },
        }
      },
    },

    'effect-run-via-runtime': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          run: 'Use runPromise from src/effect/runtime.ts. Effect.{{name}} rejects with a FiberFailure instead of the original error.',
        },
      },
      create(context) {
        const RUNNERS = ['runPromise', 'runPromiseExit', 'runSync', 'runSyncExit', 'runFork', 'runCallback']
        return {
          MemberExpression(node) {
            const name = memberName(node)
            if (objectName(node) === 'Effect' && RUNNERS.includes(name)) context.report({ node, messageId: 'run', data: { name } })
          },
        }
      },
    },

    'effect-no-throw-in-gen': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          throwing: 'Inside an Effect generator, fail with `yield* Effect.fail(new TaggedError(…))` and recover with Effect.catchTag; {{what}} escapes the typed error channel.',
        },
      },
      create(context) {
        const isEffectGen = (fn) => {
          if (fn?.type !== 'FunctionExpression' || !fn.generator) return false
          const call = fn.parent
          if (call?.type !== 'CallExpression' || !call.arguments.includes(fn)) return false
          const callee = call.callee
          if (objectName(callee) === 'Effect' && memberName(callee) === 'gen') return true
          // Effect.fn("Name")(function* () {})
          return callee.type === 'CallExpression' && objectName(callee.callee) === 'Effect' && memberName(callee.callee) === 'fn'
        }
        const nearestFunction = (node) => {
          let current = node.parent
          while (current && !/Function/.test(current.type)) current = current.parent
          return current
        }
        const check = (what) => (node) => {
          if (isEffectGen(nearestFunction(node))) context.report({ node, messageId: 'throwing', data: { what } })
        }
        return { ThrowStatement: check('throw'), TryStatement: check('try/catch') }
      },
    },

    'storage-keys-from-constants': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          key: 'Storage keys have one home: name this key in src/lib/constants.ts and import it.',
        },
      },
      create(context) {
        return {
          CallExpression(node) {
            const callee = node.callee
            if (!['getItem', 'setItem', 'removeItem'].includes(memberName(callee))) return
            if (!['localStorage', 'sessionStorage'].includes(objectName(callee) ?? memberName(callee.object))) return
            const key = node.arguments[0]
            if (key?.type === 'Literal' || key?.type === 'TemplateLiteral') context.report({ node: key, messageId: 'key' })
          },
        }
      },
    },

    'trips-glass-lazy': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          glass: 'GlassLayer and the rest of pages/Trips/glass/ load lazily (lazyRetry(() => import(…))); only glass/look, glass/LookToggle and glass/glass.css may be imported statically.',
        },
      },
      create(context) {
        return {
          ImportDeclaration(node) {
            if (node.importKind === 'type') return
            const source = node.source.value
            if (/(^|\/)glass\//.test(source) && !/(^|\/)glass\/(look|LookToggle|glass\.css)$/.test(source)) {
              context.report({ node, messageId: 'glass' })
            }
          },
        }
      },
    },

    'no-effect-layers': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          layer: 'Frontend I/O is Effect.fn + runPromise. Effect.Service, Layer, Context and @effect/platform are not used here unless a module has real injectable dependencies.',
        },
      },
      create(context) {
        return {
          ImportDeclaration(node) {
            const source = node.source.value
            if (/^@effect\/platform|^@effect-atom\//.test(source)) context.report({ node, messageId: 'layer' })
            if (source !== 'effect') return
            for (const spec of node.specifiers) {
              if (spec.type === 'ImportSpecifier' && ['Layer', 'Context', 'ManagedRuntime'].includes(spec.imported.name)) {
                context.report({ node: spec, messageId: 'layer' })
              }
            }
          },
          MemberExpression(node) {
            if (objectName(node) === 'Effect' && memberName(node) === 'Service') context.report({ node, messageId: 'layer' })
          },
        }
      },
    },

    'schema-decode-only-for-errors': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          decode: 'Schema.{{name}} strips unknown keys. Decode error envelopes only (src/effect/); never Trip, ExtractedPlace or other evolving documents.',
        },
      },
      create(context) {
        return {
          MemberExpression(node) {
            const name = memberName(node)
            if (objectName(node) === 'Schema' && name && /^(decode|validate|parse)/.test(name)) {
              context.report({ node, messageId: 'decode', data: { name } })
            }
          },
        }
      },
    },

    'lazy-via-lazy-retry': bannedImports(
      'react',
      ['lazy'],
      'Use lazyRetry from src/lib/lazyRetry.ts: one retry and a 20 s deadline, so a chunk lost in a deploy reloads instead of spinning.',
    ),

    'no-react-activity': bannedImports(
      'react',
      ['Activity', 'unstable_Activity'],
      'Do not hide views with React {{name}}: a hidden WebGL view keeps its GPU context. Unmount it.',
    ),

    'use-effect-event-only-in-cloud-sync': bannedImports(
      'react',
      ['useEffectEvent'],
      'useEffectEvent may not be passed as an argument; read changing values in long-lived callbacks with useLatestCallback (src/hooks/useLatestCallback.ts).',
    ),

    'trips-portal-scope': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          scope: 'Portaled Trips UI leaves the .trips subtree and loses --trips-* / --brand-* / --ta-*. Use Modal from components/kit.tsx, or give the portal root the "trips" class ("trips trips-portal").',
        },
      },
      create(context) {
        const check = (node, root) => {
          if (!root || !classTokens(root).includes('trips')) context.report({ node, messageId: 'scope' })
        }
        return {
          CallExpression(node) {
            const callee = node.callee
            const isPortal = (callee.type === 'Identifier' && callee.name === 'createPortal') || memberName(callee) === 'createPortal'
            if (!isPortal) return
            const arg = node.arguments[0]
            check(node, arg?.type === 'JSXElement' ? arg : arg?.type === 'JSXFragment' ? firstElement(arg.children) : null)
          },
          JSXElement(node) {
            const name = node.openingElement.name
            if (name.type === 'JSXMemberExpression' && name.property.name === 'Portal') check(node, firstElement(node.children))
          },
        }
      },
    },

    'stylex-no-ampersand-selectors': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          amp: 'StyleX compiles "&" to :scope, so "{{key}}" never matches. Use stylex.when.ancestor(…) with stylex.defaultMarker(), or a semantic class in index.css.',
        },
      },
      create(context) {
        return {
          Property(node) {
            const key = node.key.type === 'Literal' ? node.key.value : null
            if (typeof key === 'string' && key.includes('&')) context.report({ node, messageId: 'amp', data: { key } })
          },
        }
      },
    },

    'ime-via-composing': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          ime: 'Check input-method composition with composing(event) from src/lib/ime.ts: Safari ends the composition before its Enter (keyCode 229, isComposing false), so a bare isComposing check submits half-typed Korean or Japanese.',
        },
      },
      create(context) {
        const is229 = (node) => node.type === 'Literal' && node.value === 229
        return {
          MemberExpression(node) {
            if (memberName(node) === 'isComposing') context.report({ node, messageId: 'ime' })
          },
          BinaryExpression(node) {
            if (!['===', '==', '!==', '!='].includes(node.operator)) return
            const [a, b] = [node.left, node.right]
            if ((memberName(a) === 'keyCode' && is229(b)) || (memberName(b) === 'keyCode' && is229(a))) {
              context.report({ node, messageId: 'ime' })
            }
          },
        }
      },
    },

    'trips-no-native-pickers': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          select: 'Trips has no native <select>: use Select from components/Select.tsx (tests pick with pickOption).',
          date: 'Trips has no native {{type}} input: use DateRange from components/DateRange.tsx or bookings/TimeField.tsx.',
        },
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            if (node.name.type !== 'JSXIdentifier') return
            if (node.name.name === 'select') context.report({ node, messageId: 'select' })
            if (node.name.name !== 'input') return
            for (const attr of node.attributes) {
              if (attr.type !== 'JSXAttribute' || attr.name.name !== 'type') continue
              const value = attr.value?.type === 'Literal' ? attr.value.value : attr.value?.expression?.type === 'Literal' ? attr.value.expression.value : null
              if (['date', 'datetime-local', 'month', 'week'].includes(value)) context.report({ node, messageId: 'date', data: { type: value } })
            }
          },
        }
      },
    },

    'trips-maplibre-only': {
      meta: {
        type: 'problem',
        schema: [],
        messages: { map: 'Every Trips map is MapLibre through map/engine.ts (a lazy chunk); do not add {{source}}.' },
      },
      create(context) {
        const banned = /^(leaflet|react-leaflet|mapbox-gl|@mapbox\/|@googlemaps\/|@react-google-maps\/|google-map-react|ol$|ol\/)/
        const check = (node, source) => {
          if (typeof source === 'string' && banned.test(source)) context.report({ node, messageId: 'map', data: { source } })
        }
        return {
          ImportDeclaration: (node) => check(node, node.source.value),
          ImportExpression: (node) => node.source.type === 'Literal' && check(node, node.source.value),
        }
      },
    },

    'trips-controls-styled': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          bare: '.trips turns the browser focus outline off, so a bare <{{tag}}> has no visible focus ring and no 44 px target. Compose an a.* primitive from atlas.stylex.ts ({...sx(a.btn)}, a.focusable) or a kit component.',
        },
      },
      create(context) {
        const CONTROLS = new Set(['a', 'button', 'input', 'textarea', 'select', 'summary'])
        return {
          JSXOpeningElement(node) {
            if (node.name.type !== 'JSXIdentifier' || !CONTROLS.has(node.name.name)) return
            const attr = (name) => node.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === name)
            const styled = node.attributes.some((a) => a.type === 'JSXSpreadAttribute') || attr('className') || attr('style')
            const type = attr('type')?.value
            const hidden = type?.type === 'Literal' && type.value === 'hidden'
            if (!styled && !hidden) context.report({ node, messageId: 'bare', data: { tag: node.name.name } })
          },
        }
      },
    },

    'stylex-no-define-vars': bannedImports(
      '@stylexjs/stylex',
      ['defineVars', 'createTheme', 'defineConsts'],
      'Route tokens are CSS custom properties in index.css (or chat/chat.css), not stylex.{{name}}.',
    ),
  },
}
