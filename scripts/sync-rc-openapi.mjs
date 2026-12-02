import fs from 'node:fs';

const root = process.cwd();
const openapiPath = 'contracts/openapi/v1/openapi.yaml';
const inventoryPath = 'contracts/api/api-inventory.v1.json';
const consolidatedPolicyPath = 'contracts/openapi/v1/operation-policy.json';
const apiDir = 'contracts/api';

const readJson = (rel) => JSON.parse(fs.readFileSync(`${root}/${rel}`, 'utf8'));
const writeJson = (rel, value) => fs.writeFileSync(`${root}/${rel}`, `${JSON.stringify(value, null, 2)}\n`);

const normalizePath = (value) => {
  const path = String(value);
  if (path.startsWith('/v1/')) return path;
  if (path === '/v1') return path;
  return path.startsWith('/') ? `/v1${path}` : `/v1/${path}`;
};

const openapiPathFromCanonical = (canonicalPath) => {
  const normalized = normalizePath(canonicalPath);
  return normalized === '/v1' ? '/' : normalized.replace(/^\/v1/, '');
};

const operationKey = (method, path) => `${String(method).toUpperCase()} ${normalizePath(path)}`;

const tagToDomain = {
  Auth: 'auth_identity',
  Users: 'users_accounts',
  Contents: 'content',
  Media: 'media',
  Comments: 'interaction',
  Interactions: 'interaction',
  Feed: 'feed',
  Search: 'search_discovery',
  Notifications: 'notification',
  Creators: 'creator_ip_mcn',
  IPs: 'creator_ip_mcn',
  Organizations: 'creator_ip_mcn',
  Admin: 'audit_compliance',
};

function inferDomain(path, tags = []) {
  const p = normalizePath(path);
  if (p.startsWith('/v1/developer/')) return 'open_platform';
  if (p.startsWith('/v1/analytics/')) return 'analytics';
  if (p.startsWith('/v1/recommendation/') || p.startsWith('/v1/realtime/')) return 'recommendation_realtime';
  if (p.startsWith('/v1/memberships/') || p.startsWith('/v1/subscriptions') || p.startsWith('/v1/entitlements/') || p === '/v1/entitlements' || p.startsWith('/v1/plans') || p.startsWith('/v1/payments/')) return 'subscription_entitlement_payment';
  if (p.startsWith('/v1/audit/') || p.startsWith('/v1/account/data-')) return 'audit_compliance';
  if (p.startsWith('/v1/mcn/') || p.startsWith('/v1/ip/') || p.startsWith('/v1/creator/') || p.startsWith('/v1/organizations/')) return 'creator_ip_mcn';
  for (const tag of tags) if (tagToDomain[tag]) return tagToDomain[tag];
  if (p.startsWith('/v1/auth/')) return 'auth_identity';
  if (p.startsWith('/v1/users/') || p.startsWith('/v1/accounts/')) return 'users_accounts';
  if (p.startsWith('/v1/content') || p.startsWith('/v1/articles/') || p.startsWith('/v1/posts/') || p.startsWith('/v1/galleries/') || p.startsWith('/v1/contents/')) return 'content';
  if (p.startsWith('/v1/media/')) return 'media';
  if (p.startsWith('/v1/feed')) return 'feed';
  if (p.startsWith('/v1/search') || p.startsWith('/v1/discovery/')) return 'search_discovery';
  if (p.startsWith('/v1/notifications') || p.startsWith('/v1/notification-preferences')) return 'notification';
  if (p.startsWith('/v1/comments/') || p.startsWith('/v1/interactions/') || p.startsWith('/v1/social/')) return 'interaction';
  return 'content';
}

function pascal(segment) {
  const clean = String(segment).replace(/[{}]/g, '').replace(/[^A-Za-z0-9]+/g, ' ');
  return clean.split(/\s+/).filter(Boolean).map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join('');
}

function generatedOperationId(method, path) {
  const parts = normalizePath(path).replace(/^\/v1\/?/, '').split('/').filter(Boolean).map(pascal);
  const base = `${String(method).toLowerCase()}${parts.join('') || 'Root'}`;
  return base.charAt(0).toLowerCase() + base.slice(1);
}

function pathParameterNames(path) {
  return [...normalizePath(path).matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
}

function loadDomainPolicies() {
  const result = [];
  for (const name of fs.readdirSync(`${root}/${apiDir}`).filter((n) => n.endsWith('-operation-policy.v1.json')).sort()) {
    const doc = readJson(`${apiDir}/${name}`);
    for (const operation of doc.operations ?? []) {
      if (!operation?.operationId || !operation?.method || !operation?.path) continue;
      result.push({ ...operation, __source: `${apiDir}/${name}` });
    }
  }
  return result;
}

function parseOpenApi(raw = fs.readFileSync(`${root}/${openapiPath}`, 'utf8')) {
  const lines = raw.split(/\r?\n/);
  const operations = [];
  let currentPath = null;
  let currentMethod = null;
  let currentOperationId = null;
  let currentTags = [];

  const flush = () => {
    if (currentPath && currentMethod && currentOperationId) {
      operations.push({
        operationId: currentOperationId,
        method: currentMethod,
        path: normalizePath(currentPath),
        openapiPath: currentPath,
        tags: currentTags,
        domain: inferDomain(currentPath, currentTags),
      });
    }
    currentOperationId = null;
    currentTags = [];
  };

  for (const line of lines) {
    if (line === 'components:') {
      flush();
      currentPath = null;
      currentMethod = null;
      continue;
    }
    const pathMatch = line.match(/^  (\/[^:#]+):\s*$/);
    if (pathMatch) {
      flush();
      currentPath = pathMatch[1].trim();
      currentMethod = null;
      continue;
    }
    const methodMatch = line.match(/^    (get|post|put|patch|delete|head|options|trace):\s*$/i);
    if (methodMatch && currentPath) {
      flush();
      currentMethod = methodMatch[1].toUpperCase();
      continue;
    }
    if (!currentPath || !currentMethod) continue;
    const operationMatch = line.match(/^\s+operationId:\s*([^#\s]+)\s*(?:#.*)?$/);
    if (operationMatch) currentOperationId = operationMatch[1].trim();
    const tagsMatch = line.match(/^\s+tags:\s*\[([^\]]*)\]\s*$/);
    if (tagsMatch) currentTags = tagsMatch[1].split(',').map((x) => x.trim()).filter(Boolean);
  }
  flush();
  return operations;
}

function buildCommerceOpenApiOperation({ operationId, method }) {
  const security = [
    '      security:',
    '        - sessionCookieAuth: []',
    '        - bearerAuth: []',
  ];
  const listParameters = [
    '      parameters:',
    '        - name: limit',
    '          in: query',
    '          required: false',
    '          schema: { type: integer, minimum: 1, maximum: 50, default: 20 }',
    '        - name: cursor',
    '          in: query',
    '          required: false',
    '          schema: { type: string, minLength: 1, maxLength: 512 }',
  ];
  const envelope = (item) => ({
    type: 'object',
    additionalProperties: false,
    required: ['data', 'requestId'],
    properties: {
      data: {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'nextCursor', 'hasMore'],
        properties: {
          items: { type: 'array', maxItems: 50, items: item },
          nextCursor: { type: ['string', 'null'], maxLength: 512 },
          hasMore: { type: 'boolean' },
        },
      },
      requestId: { type: 'string', pattern: '^req_[A-Za-z0-9_-]{1,123}$' },
    },
  });
  const itemSchemas = {
    getPaymentsHistory: {
      type: 'object', additionalProperties: false,
      required: ['paymentId', 'orderId', 'amountMinor', 'currency', 'status', 'version', 'providerUpdatedAt', 'createdAt', 'updatedAt', 'refundedMinor'],
      properties: {
        paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
        orderId: { type: 'string', pattern: '^ord_[A-Za-z0-9_-]{1,90}$' },
        amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        status: { type: 'string', maxLength: 64 },
        version: { type: 'integer', minimum: 1 },
        providerUpdatedAt: { type: ['string', 'null'], format: 'date-time' },
        createdAt: { type: 'string', format: 'date-time' },
        updatedAt: { type: 'string', format: 'date-time' },
        refundedMinor: { type: 'integer', minimum: 0, maximum: 9007199254740991 },
      },
    },
    getPaymentsRefunds: {
      type: 'object', additionalProperties: false,
      required: ['refundId', 'paymentId', 'orderId', 'amountMinor', 'currency', 'status', 'reason', 'version', 'providerUpdatedAt', 'createdAt', 'updatedAt'],
      properties: {
        refundId: { type: 'string', pattern: '^ref_[A-Za-z0-9]{26}$' },
        paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
        orderId: { type: 'string', pattern: '^ord_[A-Za-z0-9_-]{1,90}$' },
        amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        status: { type: 'string', enum: ['REQUESTED', 'PENDING', 'SUCCEEDED', 'FAILED', 'REVIEW', 'RECONCILIATION_REQUIRED'] },
        reason: { type: ['string', 'null'], maxLength: 255 },
        version: { type: 'integer', minimum: 1 },
        providerUpdatedAt: { type: ['string', 'null'], format: 'date-time' },
        createdAt: { type: 'string', format: 'date-time' },
        updatedAt: { type: 'string', format: 'date-time' },
      },
    },
    getBillingDocuments: {
      type: 'object', additionalProperties: false,
      required: ['documentId', 'documentType', 'documentNumber', 'orderId', 'paymentId', 'amountMinor', 'currency', 'snapshot', 'issuedAt', 'createdAt'],
      properties: {
        documentId: { type: 'string', minLength: 1, maxLength: 128 },
        documentType: { type: 'string', enum: ['INVOICE', 'RECEIPT'] },
        documentNumber: { type: 'string', minLength: 1, maxLength: 128 },
        orderId: { type: 'string', pattern: '^ord_[A-Za-z0-9_-]{1,90}$' },
        paymentId: { type: ['string', 'null'], pattern: '^pay_[A-Za-z0-9]{26}$' },
        amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        snapshot: { type: 'object', additionalProperties: true },
        issuedAt: { type: 'string', format: 'date-time' },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
  };
  const methods = {
    getPaymentsHistory: 'List the authenticated customer payment history',
    getPaymentsRefunds: 'List the authenticated customer refund history',
    getBillingDocuments: 'List the authenticated customer invoices and receipts',
  };
  if (operationId === 'getCommerceMarketEligibility' && method === 'GET') {
    const responseSchema = {
      type: 'object',
      additionalProperties: false,
      required: ['data', 'requestId'],
      properties: {
        data: {
          type: 'object',
          additionalProperties: false,
          required: ['eligible', 'marketCode', 'checkedAt'],
          properties: {
            eligible: { type: 'boolean', const: true },
            marketCode: { type: 'string', maxLength: 11, pattern: '^[A-Z]{2}(-[A-Z0-9]{1,8})?
    const requestSchema = {
      type: 'object', additionalProperties: false,
      required: ['paymentId', 'amountMinor', 'currency'],
      properties: {
        paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
        amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        reason: { type: 'string', maxLength: 255 },
      },
    };
    const responseSchema = {
      type: 'object', additionalProperties: false,
      required: ['data', 'requestId'],
      properties: {
        data: {
          type: 'object', additionalProperties: false,
          required: ['refundId', 'paymentId', 'orderId', 'amountMinor', 'capturedAmountMinor', 'currency', 'status', 'reason', 'version', 'providerUpdatedAt', 'createdAt', 'updatedAt', 'replayed'],
          properties: {
            refundId: { type: 'string', pattern: '^ref_[A-Za-z0-9]{26}$' },
            paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
            orderId: { type: 'string', pattern: '^ord_[A-Za-z0-9_-]{1,90}$' },
            amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            capturedAmountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            status: { type: 'string', enum: ['REQUESTED', 'PENDING', 'SUCCEEDED', 'FAILED', 'REVIEW', 'RECONCILIATION_REQUIRED'] },
            reason: { type: ['string', 'null'], maxLength: 255 },
            version: { type: 'integer', minimum: 1 },
            providerUpdatedAt: { type: ['string', 'null'], format: 'date-time' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
            replayed: { type: 'boolean' },
          },
        },
        requestId: { type: 'string', pattern: '^req_[A-Za-z0-9_-]{1,123}$' },
      },
    };
    return [
      '    post:',
      '      tags: [Commerce]',
      '      summary: Create a full or partial refund for an owned payment',
      '      description: W01 authorizes the own-Payment permission. W07 verifies D1-04 ownership and Hyperswitch amount_received, reserves a stable refund ID, and waits for a signed webhook to confirm the final refund state.',
      '      operationId: postPaymentsRefunds',
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION_AND_SECRETS',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      '      parameters:',
      "        - $ref: '#/components/parameters/IdempotencyKeyRequired'",
      '      requestBody:',
      '        required: true',
      '        content:',
      '          application/json:',
      '            schema: ' + JSON.stringify(requestSchema),
      '      responses:',
      "        '202':",
      '          description: Refund submitted or awaiting signed provider confirmation.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '200':",
      '          description: Idempotent replay of a finalized refund.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '404': { $ref: '#/components/responses/NotFound' }",
      "        '409': { $ref: '#/components/responses/InvalidState' }",
      "        '428': { $ref: '#/components/responses/PreconditionRequired' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  if (method === 'GET' && Object.prototype.hasOwnProperty.call(itemSchemas, operationId)) {
    return [
      '    get:',
      '      tags: [Commerce]',
      "      summary: " + methods[operationId],
      '      operationId: ' + operationId,
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      ...listParameters,
      '      responses:',
      "        '200':",
      '          description: Customer-owned records returned using bounded keyset pagination.',
      '          headers:',
      '            Cache-Control:',
      '              schema: { type: string, const: no-store }',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(envelope(itemSchemas[operationId])),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  return null;
}

function replaceExistingOpenApiOperation(raw, rawPath, method, methodBlock) {
  const lines = raw.split('\n');
  const pathHeader = '  ' + rawPath + ':';
  const pathStart = lines.findIndex((line) => line === pathHeader);
  if (pathStart < 0) return null;
  const pathEnd = lines.findIndex((line, index) => index > pathStart && ((line.startsWith('  /') && line.endsWith(':')) || line === 'components:'));
  const effectivePathEnd = pathEnd < 0 ? lines.length : pathEnd;
  const methodHeader = '    ' + String(method).toLowerCase() + ':';
  const methodStart = lines.findIndex((line, index) => index > pathStart && index < effectivePathEnd && line === methodHeader);
  if (methodStart < 0) return null;
  const methodHeaders = new Set(['    get:', '    post:', '    put:', '    patch:', '    delete:', '    head:', '    options:', '    trace:']);
  let methodEnd = effectivePathEnd;
  for (let index = methodStart + 1; index < effectivePathEnd; index += 1) {
    if (methodHeaders.has(lines[index])) { methodEnd = index; break; }
  }
  return [...lines.slice(0, methodStart), ...methodBlock.split('\n'), ...lines.slice(methodEnd)].join('\n');
}

function insertIntoExistingPath(raw, rawPath, methodBlocks) {
  let next = raw;
  for (const methodBlock of methodBlocks) {
    const lines = next.split('\n');
    const pathHeader = '  ' + rawPath + ':';
    const pathStart = lines.findIndex((line) => line === pathHeader);
    if (pathStart < 0) return null;
    let pathEnd = lines.length;
    for (let index = pathStart + 1; index < lines.length; index += 1) {
      if ((lines[index].startsWith('  /') && lines[index].endsWith(':')) || lines[index] === 'components:') { pathEnd = index; break; }
    }
    next = [...lines.slice(0, pathEnd), '', ...methodBlock.split('\n'), ...lines.slice(pathEnd)].join('\n');
  }
  return next;
}

function addOpenApiOperations(raw, missing) {
  if (!missing.length) return { raw, added: 0 };
  let next = raw;
  let added = 0;
  const existingOperations = parseOpenApi(next);
  const existingKeys = new Set(existingOperations.map((item) => operationKey(item.method, item.path)));
  const grouped = new Map();
  for (const operation of missing) {
    const key = operationKey(operation.method, operation.path);
    if (existingKeys.has(key)) continue;
    const rawPath = openapiPathFromCanonical(operation.path);
    if (!grouped.has(rawPath)) grouped.set(rawPath, []);
    grouped.get(rawPath).push(operation);
  }
  const newPaths = [];
  for (const [rawPath, operations] of [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    operations.sort((left, right) => left.method.localeCompare(right.method));
    const methodBlocks = operations.map((operation) => buildOpenApiOperation(operation));
    if (next.split('\n').includes('  ' + rawPath + ':')) {
      const changed = insertIntoExistingPath(next, rawPath, methodBlocks);
      if (changed !== null) { next = changed; added += operations.length; }
    } else {
      newPaths.push('  ' + rawPath + ':\n' + methodBlocks.join('\n\n'));
      added += operations.length;
    }
  }
  if (newPaths.length) {
    const marker = '\ncomponents:\n';
    const index = next.indexOf(marker);
    if (index < 0) throw new Error('canonical OpenAPI components marker not found');
    next = next.slice(0, index) + '\n' + newPaths.join('\n\n') + '\n' + next.slice(index);
  }
  return { raw: next, added };
}
function ensureDiscoveryDraftPathParameters(raw) {
  const lines = raw.split(/\r?\n/);
  const insertions = [];
  const methodLine = /^    (get|post|put|patch|delete|head|options|trace):\s*$/i;
  const pathLine = /^  (\/[^:#]+):\s*$/;
  const lowerFirst = (value) => value.charAt(0).toLowerCase() + value.slice(1);
  const parameterRefName = (line) => {
    const match = line.match(/#\/components\/parameters\/([A-Za-z0-9_-]+)/);
    return match ? lowerFirst(match[1]) : null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const pathMatch = lines[index].match(pathLine);
    if (!pathMatch) continue;
    const rawPath = pathMatch[1];
    const expected = pathParameterNames(rawPath);
    if (!expected.length) continue;

    let pathEnd = lines.length;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (pathLine.test(lines[cursor]) || lines[cursor] === 'components:') {
        pathEnd = cursor;
        break;
      }
    }

    const pathItemBlock = lines.slice(index + 1, pathEnd);
    const pathParametersStart = pathItemBlock.findIndex((line) => line === '    parameters:');
    const pathParameterNamesSet = new Set();
    if (pathParametersStart >= 0) {
      for (let cursor = pathParametersStart + 1; cursor < pathItemBlock.length; cursor += 1) {
        if (/^    [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(pathItemBlock[cursor])) break;
        const nameMatch = pathItemBlock[cursor].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
        if (nameMatch) pathParameterNamesSet.add(nameMatch[1]);
        const referenceName = parameterRefName(pathItemBlock[cursor]);
        if (referenceName) pathParameterNamesSet.add(referenceName);
      }
    }

    for (let cursor = index + 1; cursor < pathEnd; cursor += 1) {
      if (!methodLine.test(lines[cursor])) continue;
      let operationEnd = cursor + 1;
      while (operationEnd < pathEnd && !methodLine.test(lines[operationEnd])) operationEnd += 1;
      const operation = lines.slice(cursor, operationEnd);
      if (!operation.some((line) => /^\s*x-luckread-contract-status:\s*DISCOVERY_DRAFT\s*$/.test(line))) {
        cursor = operationEnd - 1;
        continue;
      }

      const parametersStart = operation.findIndex((line) => line === '      parameters:');
      let parametersEnd = operation.length;
      const existing = new Set(pathParameterNamesSet);
      if (parametersStart >= 0) {
        parametersEnd = operation.findIndex((line, offset) => offset > parametersStart && /^      [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(line));
        if (parametersEnd < 0) parametersEnd = operation.length;
        for (let offset = parametersStart + 1; offset < parametersEnd; offset += 1) {
          const nameMatch = operation[offset].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
          if (nameMatch) existing.add(nameMatch[1]);
          const referenceName = parameterRefName(operation[offset]);
          if (referenceName) existing.add(referenceName);
        }
      }

      const missing = expected.filter((name) => !existing.has(name));
      if (missing.length) {
        const parameterLines = [];
        if (parametersStart < 0) parameterLines.push('      parameters:');
        for (const name of missing) {
          parameterLines.push('        - name: ' + name);
          parameterLines.push('          in: path');
          parameterLines.push('          required: true');
          parameterLines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
        }
        const responseIndex = operation.findIndex((line) => line === '      responses:');
        const insertAt = parametersStart >= 0
          ? cursor + parametersEnd
          : cursor + (responseIndex >= 0 ? responseIndex : operation.length);
        insertions.push({ at: insertAt, lines: parameterLines });
      }
      cursor = operationEnd - 1;
    }
    index = pathEnd - 1;
  }

  for (const insertion of insertions.sort((left, right) => right.at - left.at)) {
    lines.splice(insertion.at, 0, ...insertion.lines);
  }
  return lines.join('\n');
}

function buildOpenApiOperation({ operationId, method, canonicalPath, domain }) {
  const commerceBlock = buildCommerceOpenApiOperation({ operationId, method });
  if (commerceBlock) return commerceBlock;
  const tagMap = {
    auth_identity: 'Auth',
    users_accounts: 'Users',
    content: 'Contents',
    media: 'Media',
    feed: 'Feed',
    interaction: 'Interactions',
    notification: 'Notifications',
    search_discovery: 'Search',
    creator_ip_mcn: 'Creators',
    subscription_entitlement_payment: 'Users',
    audit_compliance: 'Admin',
    analytics: 'Analytics',
    recommendation_realtime: 'Feed',
    open_platform: 'Developer',
  };
  const params = pathParameterNames(canonicalPath);
  const lines = [];
  lines.push(`    ${method.toLowerCase()}:`);
  lines.push(`      tags: [${tagMap[domain] ?? 'Contents'}]`);
  lines.push(`      summary: Discovery draft for ${method} ${canonicalPath}`);
  lines.push(`      operationId: ${operationId}`);
  lines.push('      x-luckread-contract-status: DISCOVERY_DRAFT');
  lines.push(`      x-luckread-source: ${inventoryPath}`);
  if (params.length) {
    lines.push('      parameters:');
    for (const name of params) {
      lines.push(`        - name: ${name}`);
      lines.push('          in: path');
      lines.push('          required: true');
      lines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
    }
  }
  lines.push('      responses:');
  lines.push('        default:');
  lines.push('          description: Discovery-only operation; detailed response contract remains to be closed.');
  return lines.join('\n');
}

const inventory = readJson(inventoryPath);
const domainPolicies = loadDomainPolicies();
const openapiRaw = fs.readFileSync(`${root}/${openapiPath}`, 'utf8');
const openapiOperations = parseOpenApi(openapiRaw);

const inventoryRecords = [];
for (const [domain, group] of Object.entries(inventory.domains ?? {})) {
  for (const raw of group.endpoint_groups ?? []) {
    const match = String(raw).match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/v1\/\S+)$/);
    if (!match) continue;
    inventoryRecords.push({ method: match[1], path: match[2], domain });
  }
}

const inventoryMap = new Map(inventoryRecords.map((x) => [operationKey(x.method, x.path), x]));
const openapiMap = new Map(openapiOperations.map((x) => [operationKey(x.method, x.path), x]));

let addedToInventory = 0;
for (const op of openapiOperations.sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)))) {
  const key = operationKey(op.method, op.path);
  if (inventoryMap.has(key)) continue;
  const domain = inferDomain(op.path, op.tags);
  if (!inventory.domains[domain]) inventory.domains[domain] = { required: true, endpoint_groups: [] };
  inventory.domains[domain].endpoint_groups.push(`${op.method} ${op.path}`);
  inventoryMap.set(key, { method: op.method, path: op.path, domain });
  addedToInventory += 1;
}
for (const group of Object.values(inventory.domains ?? {})) group.endpoint_groups = [...new Set(group.endpoint_groups)].sort();

const missingOpenApi = [];
for (const [key, record] of inventoryMap) {
  if (openapiMap.has(key)) continue;
  const separator = key.indexOf(' ');
  const method = key.slice(0, separator);
  const path = key.slice(separator + 1);
  const exactPolicy = domainPolicies.find((p) => operationKey(p.method, p.path) === key);
  const operationId = exactPolicy?.operationId ?? generatedOperationId(method, path);
  missingOpenApi.push({ operationId, method, path, domain: record.domain });
}

const { raw: openapiWithOperations, added: addedToOpenApi } = addOpenApiOperations(openapiRaw, missingOpenApi);
const openapiNext = ensureDiscoveryDraftPathParameters(openapiWithOperations);
if (openapiNext !== openapiRaw) fs.writeFileSync(`${root}/${openapiPath}`, openapiNext);



const effectiveOpenApi = parseOpenApi(openapiNext);
const effectiveByKey = new Map(effectiveOpenApi.map((x) => [operationKey(x.method, x.path), x]));

const requiredCommerceOperationIds = new Set([
  'postPaymentsRefunds',
  'getPaymentsHistory',
  'getPaymentsRefunds',
  'getBillingDocuments',
]);
for (const policy of domainPolicies.filter((item) => requiredCommerceOperationIds.has(item.operationId))) {
  const effective = effectiveByKey.get(operationKey(policy.method, policy.path));
  if (!effective || effective.operationId !== policy.operationId) {
    throw new Error(`commerce OpenAPI operation was not synchronized: ${policy.method} ${policy.path} (${policy.operationId})`);
  }
}

const existingPolicy = fs.existsSync(`${root}/${consolidatedPolicyPath}`) ? readJson(consolidatedPolicyPath) : { version: '1.0.0', operations: [] };
const existingPolicyById = new Map((existingPolicy.operations ?? []).map((x) => [x.operationId, x]));
const policyByMethodPath = new Map(domainPolicies.map((p) => [operationKey(p.method, p.path), p]));
const targetOperations = [...effectiveByKey.values()].sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)));
const usedIds = new Set();
const consolidatedOperations = [];

for (const op of targetOperations) {
  const key = operationKey(op.method, op.path);
  const source = policyByMethodPath.get(key);
  const existing = existingPolicyById.get(op.operationId) ?? (source?.operationId ? existingPolicyById.get(source.operationId) : null);
  let operationId = op.operationId;
  while (usedIds.has(operationId)) operationId = `${operationId}Op`;
  usedIds.add(operationId);

  if (existing) {
    const merged = { ...existing, operationId };
    if (source?.__source === `${apiDir}/commerce-operation-policy.v1.json`) {
      const method = String(op.method).toUpperCase();
      const authorization = source.authorization;
      merged.auth = {
        mode: authorization?.required === false ? 'public' : 'permission',
      };
      merged.permissions = authorization?.permission ? [authorization.permission] : [];
      merged.auditRequired = method !== 'GET' && method !== 'HEAD';
      merged.idempotencyRequired = source.idempotency?.required === true;
      merged.optimisticLockRequired = source.retry?.requiresOptimisticConcurrency === true;
      merged['x-luckread-contract-status'] = source.status ?? merged['x-luckread-contract-status'] ?? 'DISCOVERY_DRAFT';
      merged['x-luckread-source'] = source.__source ?? merged['x-luckread-source'] ?? inventoryPath;
    }
    consolidatedOperations.push(merged);
    continue;
  }

  const authorization = source?.authorization;
  const retry = source?.retry;
  const idempotency = source?.idempotency;
  const stateful = source?.stateMachine?.required === true || operationId === 'transitionAccountState' || operationId === 'transitionContentState';
  let stateMachine = 'none';
  if (operationId === 'transitionAccountState' || /account-state/i.test(op.path)) stateMachine = 'account';
  else if (stateful) stateMachine = 'content';

  const method = String(op.method).toUpperCase();
  const authMode = authorization?.required === false ? 'public' : stateMachine !== 'none' ? 'state-machine' : 'permission';
  const permissions = authorization?.permission ? [authorization.permission] : [];
  consolidatedOperations.push({
    operationId,
    auth: { mode: authMode },
    permissions,
    auditRequired: method !== 'GET' && method !== 'HEAD',
    optimisticLockRequired: retry?.requiresOptimisticConcurrency === true,
    idempotencyRequired: idempotency?.required === true,
    stateMachine,
    'x-luckread-contract-status': source?.status ?? 'DISCOVERY_DRAFT',
    'x-luckread-source': source?.__source ?? inventoryPath,
  });
}

for (const operationId of requiredCommerceOperationIds) {
  if (!consolidatedOperations.some((item) =>
    item.operationId === operationId &&
    item['x-luckread-contract-status'] === 'CONTRACTED_PARTIAL'
  )) {
    throw new Error(`commerce consolidated operation policy was not synchronized: ${operationId}`);
  }
}

writeJson(inventoryPath, inventory);
writeJson(consolidatedPolicyPath, { ...existingPolicy, version: existingPolicy.version ?? '1.0.0', operations: consolidatedOperations });

console.log(JSON.stringify({
  status: 'SYNCHRONIZED_DRAFT',
  openapiOperations: effectiveOpenApi.length,
  inventoryOperations: inventoryMap.size,
  addedToInventory,
  addedToOpenApi,
  consolidatedPolicyOperations: consolidatedOperations.length,
  remainingInventoryWithoutOpenApi: inventoryMap.size - effectiveOpenApi.length,
}, null, 2));
 },
            checkedAt: { type: 'string', format: 'date-time' },
          },
        },
        requestId: { type: 'string', pattern: '^req_[A-Za-z0-9_-]{1,123}
    const requestSchema = {
      type: 'object', additionalProperties: false,
      required: ['paymentId', 'amountMinor', 'currency'],
      properties: {
        paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
        amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        reason: { type: 'string', maxLength: 255 },
      },
    };
    const responseSchema = {
      type: 'object', additionalProperties: false,
      required: ['data', 'requestId'],
      properties: {
        data: {
          type: 'object', additionalProperties: false,
          required: ['refundId', 'paymentId', 'orderId', 'amountMinor', 'capturedAmountMinor', 'currency', 'status', 'reason', 'version', 'providerUpdatedAt', 'createdAt', 'updatedAt', 'replayed'],
          properties: {
            refundId: { type: 'string', pattern: '^ref_[A-Za-z0-9]{26}$' },
            paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
            orderId: { type: 'string', pattern: '^ord_[A-Za-z0-9_-]{1,90}$' },
            amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            capturedAmountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            status: { type: 'string', enum: ['REQUESTED', 'PENDING', 'SUCCEEDED', 'FAILED', 'REVIEW', 'RECONCILIATION_REQUIRED'] },
            reason: { type: ['string', 'null'], maxLength: 255 },
            version: { type: 'integer', minimum: 1 },
            providerUpdatedAt: { type: ['string', 'null'], format: 'date-time' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
            replayed: { type: 'boolean' },
          },
        },
        requestId: { type: 'string', pattern: '^req_[A-Za-z0-9_-]{1,123}$' },
      },
    };
    return [
      '    post:',
      '      tags: [Commerce]',
      '      summary: Create a full or partial refund for an owned payment',
      '      description: W01 authorizes the own-Payment permission. W07 verifies D1-04 ownership and Hyperswitch amount_received, reserves a stable refund ID, and waits for a signed webhook to confirm the final refund state.',
      '      operationId: postPaymentsRefunds',
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION_AND_SECRETS',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      '      parameters:',
      "        - $ref: '#/components/parameters/IdempotencyKeyRequired'",
      '      requestBody:',
      '        required: true',
      '        content:',
      '          application/json:',
      '            schema: ' + JSON.stringify(requestSchema),
      '      responses:',
      "        '202':",
      '          description: Refund submitted or awaiting signed provider confirmation.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '200':",
      '          description: Idempotent replay of a finalized refund.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '404': { $ref: '#/components/responses/NotFound' }",
      "        '409': { $ref: '#/components/responses/InvalidState' }",
      "        '428': { $ref: '#/components/responses/PreconditionRequired' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  if (method === 'GET' && Object.prototype.hasOwnProperty.call(itemSchemas, operationId)) {
    return [
      '    get:',
      '      tags: [Commerce]',
      "      summary: " + methods[operationId],
      '      operationId: ' + operationId,
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      ...listParameters,
      '      responses:',
      "        '200':",
      '          description: Customer-owned records returned using bounded keyset pagination.',
      '          headers:',
      '            Cache-Control:',
      '              schema: { type: string, const: no-store }',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(envelope(itemSchemas[operationId])),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  return null;
}

function replaceExistingOpenApiOperation(raw, rawPath, method, methodBlock) {
  const lines = raw.split('\n');
  const pathHeader = '  ' + rawPath + ':';
  const pathStart = lines.findIndex((line) => line === pathHeader);
  if (pathStart < 0) return null;
  const pathEnd = lines.findIndex((line, index) => index > pathStart && ((line.startsWith('  /') && line.endsWith(':')) || line === 'components:'));
  const effectivePathEnd = pathEnd < 0 ? lines.length : pathEnd;
  const methodHeader = '    ' + String(method).toLowerCase() + ':';
  const methodStart = lines.findIndex((line, index) => index > pathStart && index < effectivePathEnd && line === methodHeader);
  if (methodStart < 0) return null;
  const methodHeaders = new Set(['    get:', '    post:', '    put:', '    patch:', '    delete:', '    head:', '    options:', '    trace:']);
  let methodEnd = effectivePathEnd;
  for (let index = methodStart + 1; index < effectivePathEnd; index += 1) {
    if (methodHeaders.has(lines[index])) { methodEnd = index; break; }
  }
  return [...lines.slice(0, methodStart), ...methodBlock.split('\n'), ...lines.slice(methodEnd)].join('\n');
}

function insertIntoExistingPath(raw, rawPath, methodBlocks) {
  let next = raw;
  for (const methodBlock of methodBlocks) {
    const lines = next.split('\n');
    const pathHeader = '  ' + rawPath + ':';
    const pathStart = lines.findIndex((line) => line === pathHeader);
    if (pathStart < 0) return null;
    let pathEnd = lines.length;
    for (let index = pathStart + 1; index < lines.length; index += 1) {
      if ((lines[index].startsWith('  /') && lines[index].endsWith(':')) || lines[index] === 'components:') { pathEnd = index; break; }
    }
    next = [...lines.slice(0, pathEnd), '', ...methodBlock.split('\n'), ...lines.slice(pathEnd)].join('\n');
  }
  return next;
}

function addOpenApiOperations(raw, missing) {
  if (!missing.length) return { raw, added: 0 };
  let next = raw;
  let added = 0;
  const existingOperations = parseOpenApi(next);
  const existingKeys = new Set(existingOperations.map((item) => operationKey(item.method, item.path)));
  const grouped = new Map();
  for (const operation of missing) {
    const key = operationKey(operation.method, operation.path);
    if (existingKeys.has(key)) continue;
    const rawPath = openapiPathFromCanonical(operation.path);
    if (!grouped.has(rawPath)) grouped.set(rawPath, []);
    grouped.get(rawPath).push(operation);
  }
  const newPaths = [];
  for (const [rawPath, operations] of [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    operations.sort((left, right) => left.method.localeCompare(right.method));
    const methodBlocks = operations.map((operation) => buildOpenApiOperation(operation));
    if (next.split('\n').includes('  ' + rawPath + ':')) {
      const changed = insertIntoExistingPath(next, rawPath, methodBlocks);
      if (changed !== null) { next = changed; added += operations.length; }
    } else {
      newPaths.push('  ' + rawPath + ':\n' + methodBlocks.join('\n\n'));
      added += operations.length;
    }
  }
  if (newPaths.length) {
    const marker = '\ncomponents:\n';
    const index = next.indexOf(marker);
    if (index < 0) throw new Error('canonical OpenAPI components marker not found');
    next = next.slice(0, index) + '\n' + newPaths.join('\n\n') + '\n' + next.slice(index);
  }
  return { raw: next, added };
}
function ensureDiscoveryDraftPathParameters(raw) {
  const lines = raw.split(/\r?\n/);
  const insertions = [];
  const methodLine = /^    (get|post|put|patch|delete|head|options|trace):\s*$/i;
  const pathLine = /^  (\/[^:#]+):\s*$/;
  const lowerFirst = (value) => value.charAt(0).toLowerCase() + value.slice(1);
  const parameterRefName = (line) => {
    const match = line.match(/#\/components\/parameters\/([A-Za-z0-9_-]+)/);
    return match ? lowerFirst(match[1]) : null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const pathMatch = lines[index].match(pathLine);
    if (!pathMatch) continue;
    const rawPath = pathMatch[1];
    const expected = pathParameterNames(rawPath);
    if (!expected.length) continue;

    let pathEnd = lines.length;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (pathLine.test(lines[cursor]) || lines[cursor] === 'components:') {
        pathEnd = cursor;
        break;
      }
    }

    const pathItemBlock = lines.slice(index + 1, pathEnd);
    const pathParametersStart = pathItemBlock.findIndex((line) => line === '    parameters:');
    const pathParameterNamesSet = new Set();
    if (pathParametersStart >= 0) {
      for (let cursor = pathParametersStart + 1; cursor < pathItemBlock.length; cursor += 1) {
        if (/^    [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(pathItemBlock[cursor])) break;
        const nameMatch = pathItemBlock[cursor].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
        if (nameMatch) pathParameterNamesSet.add(nameMatch[1]);
        const referenceName = parameterRefName(pathItemBlock[cursor]);
        if (referenceName) pathParameterNamesSet.add(referenceName);
      }
    }

    for (let cursor = index + 1; cursor < pathEnd; cursor += 1) {
      if (!methodLine.test(lines[cursor])) continue;
      let operationEnd = cursor + 1;
      while (operationEnd < pathEnd && !methodLine.test(lines[operationEnd])) operationEnd += 1;
      const operation = lines.slice(cursor, operationEnd);
      if (!operation.some((line) => /^\s*x-luckread-contract-status:\s*DISCOVERY_DRAFT\s*$/.test(line))) {
        cursor = operationEnd - 1;
        continue;
      }

      const parametersStart = operation.findIndex((line) => line === '      parameters:');
      let parametersEnd = operation.length;
      const existing = new Set(pathParameterNamesSet);
      if (parametersStart >= 0) {
        parametersEnd = operation.findIndex((line, offset) => offset > parametersStart && /^      [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(line));
        if (parametersEnd < 0) parametersEnd = operation.length;
        for (let offset = parametersStart + 1; offset < parametersEnd; offset += 1) {
          const nameMatch = operation[offset].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
          if (nameMatch) existing.add(nameMatch[1]);
          const referenceName = parameterRefName(operation[offset]);
          if (referenceName) existing.add(referenceName);
        }
      }

      const missing = expected.filter((name) => !existing.has(name));
      if (missing.length) {
        const parameterLines = [];
        if (parametersStart < 0) parameterLines.push('      parameters:');
        for (const name of missing) {
          parameterLines.push('        - name: ' + name);
          parameterLines.push('          in: path');
          parameterLines.push('          required: true');
          parameterLines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
        }
        const responseIndex = operation.findIndex((line) => line === '      responses:');
        const insertAt = parametersStart >= 0
          ? cursor + parametersEnd
          : cursor + (responseIndex >= 0 ? responseIndex : operation.length);
        insertions.push({ at: insertAt, lines: parameterLines });
      }
      cursor = operationEnd - 1;
    }
    index = pathEnd - 1;
  }

  for (const insertion of insertions.sort((left, right) => right.at - left.at)) {
    lines.splice(insertion.at, 0, ...insertion.lines);
  }
  return lines.join('\n');
}

function buildOpenApiOperation({ operationId, method, canonicalPath, domain }) {
  const commerceBlock = buildCommerceOpenApiOperation({ operationId, method });
  if (commerceBlock) return commerceBlock;
  const tagMap = {
    auth_identity: 'Auth',
    users_accounts: 'Users',
    content: 'Contents',
    media: 'Media',
    feed: 'Feed',
    interaction: 'Interactions',
    notification: 'Notifications',
    search_discovery: 'Search',
    creator_ip_mcn: 'Creators',
    subscription_entitlement_payment: 'Users',
    audit_compliance: 'Admin',
    analytics: 'Analytics',
    recommendation_realtime: 'Feed',
    open_platform: 'Developer',
  };
  const params = pathParameterNames(canonicalPath);
  const lines = [];
  lines.push(`    ${method.toLowerCase()}:`);
  lines.push(`      tags: [${tagMap[domain] ?? 'Contents'}]`);
  lines.push(`      summary: Discovery draft for ${method} ${canonicalPath}`);
  lines.push(`      operationId: ${operationId}`);
  lines.push('      x-luckread-contract-status: DISCOVERY_DRAFT');
  lines.push(`      x-luckread-source: ${inventoryPath}`);
  if (params.length) {
    lines.push('      parameters:');
    for (const name of params) {
      lines.push(`        - name: ${name}`);
      lines.push('          in: path');
      lines.push('          required: true');
      lines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
    }
  }
  lines.push('      responses:');
  lines.push('        default:');
  lines.push('          description: Discovery-only operation; detailed response contract remains to be closed.');
  return lines.join('\n');
}

const inventory = readJson(inventoryPath);
const domainPolicies = loadDomainPolicies();
const openapiRaw = fs.readFileSync(`${root}/${openapiPath}`, 'utf8');
const openapiOperations = parseOpenApi(openapiRaw);

const inventoryRecords = [];
for (const [domain, group] of Object.entries(inventory.domains ?? {})) {
  for (const raw of group.endpoint_groups ?? []) {
    const match = String(raw).match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/v1\/\S+)$/);
    if (!match) continue;
    inventoryRecords.push({ method: match[1], path: match[2], domain });
  }
}

const inventoryMap = new Map(inventoryRecords.map((x) => [operationKey(x.method, x.path), x]));
const openapiMap = new Map(openapiOperations.map((x) => [operationKey(x.method, x.path), x]));

let addedToInventory = 0;
for (const op of openapiOperations.sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)))) {
  const key = operationKey(op.method, op.path);
  if (inventoryMap.has(key)) continue;
  const domain = inferDomain(op.path, op.tags);
  if (!inventory.domains[domain]) inventory.domains[domain] = { required: true, endpoint_groups: [] };
  inventory.domains[domain].endpoint_groups.push(`${op.method} ${op.path}`);
  inventoryMap.set(key, { method: op.method, path: op.path, domain });
  addedToInventory += 1;
}
for (const group of Object.values(inventory.domains ?? {})) group.endpoint_groups = [...new Set(group.endpoint_groups)].sort();

const missingOpenApi = [];
for (const [key, record] of inventoryMap) {
  if (openapiMap.has(key)) continue;
  const separator = key.indexOf(' ');
  const method = key.slice(0, separator);
  const path = key.slice(separator + 1);
  const exactPolicy = domainPolicies.find((p) => operationKey(p.method, p.path) === key);
  const operationId = exactPolicy?.operationId ?? generatedOperationId(method, path);
  missingOpenApi.push({ operationId, method, path, domain: record.domain });
}

const { raw: openapiWithOperations, added: addedToOpenApi } = addOpenApiOperations(openapiRaw, missingOpenApi);
const openapiNext = ensureDiscoveryDraftPathParameters(openapiWithOperations);
if (openapiNext !== openapiRaw) fs.writeFileSync(`${root}/${openapiPath}`, openapiNext);



const effectiveOpenApi = parseOpenApi(openapiNext);
const effectiveByKey = new Map(effectiveOpenApi.map((x) => [operationKey(x.method, x.path), x]));

const requiredCommerceOperationIds = new Set([
  'postPaymentsRefunds',
  'getPaymentsHistory',
  'getPaymentsRefunds',
  'getBillingDocuments',
]);
for (const policy of domainPolicies.filter((item) => requiredCommerceOperationIds.has(item.operationId))) {
  const effective = effectiveByKey.get(operationKey(policy.method, policy.path));
  if (!effective || effective.operationId !== policy.operationId) {
    throw new Error(`commerce OpenAPI operation was not synchronized: ${policy.method} ${policy.path} (${policy.operationId})`);
  }
}

const existingPolicy = fs.existsSync(`${root}/${consolidatedPolicyPath}`) ? readJson(consolidatedPolicyPath) : { version: '1.0.0', operations: [] };
const existingPolicyById = new Map((existingPolicy.operations ?? []).map((x) => [x.operationId, x]));
const policyByMethodPath = new Map(domainPolicies.map((p) => [operationKey(p.method, p.path), p]));
const targetOperations = [...effectiveByKey.values()].sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)));
const usedIds = new Set();
const consolidatedOperations = [];

for (const op of targetOperations) {
  const key = operationKey(op.method, op.path);
  const source = policyByMethodPath.get(key);
  const existing = existingPolicyById.get(op.operationId) ?? (source?.operationId ? existingPolicyById.get(source.operationId) : null);
  let operationId = op.operationId;
  while (usedIds.has(operationId)) operationId = `${operationId}Op`;
  usedIds.add(operationId);

  if (existing) {
    const merged = { ...existing, operationId };
    if (source?.__source === `${apiDir}/commerce-operation-policy.v1.json`) {
      const method = String(op.method).toUpperCase();
      const authorization = source.authorization;
      merged.auth = {
        mode: authorization?.required === false ? 'public' : 'permission',
      };
      merged.permissions = authorization?.permission ? [authorization.permission] : [];
      merged.auditRequired = method !== 'GET' && method !== 'HEAD';
      merged.idempotencyRequired = source.idempotency?.required === true;
      merged.optimisticLockRequired = source.retry?.requiresOptimisticConcurrency === true;
      merged['x-luckread-contract-status'] = source.status ?? merged['x-luckread-contract-status'] ?? 'DISCOVERY_DRAFT';
      merged['x-luckread-source'] = source.__source ?? merged['x-luckread-source'] ?? inventoryPath;
    }
    consolidatedOperations.push(merged);
    continue;
  }

  const authorization = source?.authorization;
  const retry = source?.retry;
  const idempotency = source?.idempotency;
  const stateful = source?.stateMachine?.required === true || operationId === 'transitionAccountState' || operationId === 'transitionContentState';
  let stateMachine = 'none';
  if (operationId === 'transitionAccountState' || /account-state/i.test(op.path)) stateMachine = 'account';
  else if (stateful) stateMachine = 'content';

  const method = String(op.method).toUpperCase();
  const authMode = authorization?.required === false ? 'public' : stateMachine !== 'none' ? 'state-machine' : 'permission';
  const permissions = authorization?.permission ? [authorization.permission] : [];
  consolidatedOperations.push({
    operationId,
    auth: { mode: authMode },
    permissions,
    auditRequired: method !== 'GET' && method !== 'HEAD',
    optimisticLockRequired: retry?.requiresOptimisticConcurrency === true,
    idempotencyRequired: idempotency?.required === true,
    stateMachine,
    'x-luckread-contract-status': source?.status ?? 'DISCOVERY_DRAFT',
    'x-luckread-source': source?.__source ?? inventoryPath,
  });
}

for (const operationId of requiredCommerceOperationIds) {
  if (!consolidatedOperations.some((item) =>
    item.operationId === operationId &&
    item['x-luckread-contract-status'] === 'CONTRACTED_PARTIAL'
  )) {
    throw new Error(`commerce consolidated operation policy was not synchronized: ${operationId}`);
  }
}

writeJson(inventoryPath, inventory);
writeJson(consolidatedPolicyPath, { ...existingPolicy, version: existingPolicy.version ?? '1.0.0', operations: consolidatedOperations });

console.log(JSON.stringify({
  status: 'SYNCHRONIZED_DRAFT',
  openapiOperations: effectiveOpenApi.length,
  inventoryOperations: inventoryMap.size,
  addedToInventory,
  addedToOpenApi,
  consolidatedPolicyOperations: consolidatedOperations.length,
  remainingInventoryWithoutOpenApi: inventoryMap.size - effectiveOpenApi.length,
}, null, 2));
 },
      },
    };
    return [
      '    get:',
      '      tags: [Commerce]',
      '      summary: Check membership offer eligibility in a buyer-declared market',
      '      description: >-',
      '        Read-only preflight. W01 authenticates the buyer, requires order.create',
      '        permission, validates the explicit buyer billing market and forwards it',
      '        only through the trusted W01-to-W07 Service Binding context. W07 rechecks',
      '        the exact plan against current creator/merchant market admission, seller',
      '        qualification, W06 approval, jurisdiction policy and tax/PSP provider',
      '        capability decisions. The response is advisory only; order creation',
      '        repeats all admission checks. No order, price, payment attempt, invoice or',
      '        entitlement is created by this call.',
      '      operationId: getCommerceMarketEligibility',
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_MARKET_AND_PROVIDER_EVIDENCE',
      "      x-luckread-source: contracts/api/commerce-operation-policy.v1.json",
      ...security,
      '      parameters:',
      '        - name: planId',
      '          in: query',
      '          required: true',
      "          schema: { type: string, pattern: '^plan_[a-f0-9]{64}
    const requestSchema = {
      type: 'object', additionalProperties: false,
      required: ['paymentId', 'amountMinor', 'currency'],
      properties: {
        paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
        amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        reason: { type: 'string', maxLength: 255 },
      },
    };
    const responseSchema = {
      type: 'object', additionalProperties: false,
      required: ['data', 'requestId'],
      properties: {
        data: {
          type: 'object', additionalProperties: false,
          required: ['refundId', 'paymentId', 'orderId', 'amountMinor', 'capturedAmountMinor', 'currency', 'status', 'reason', 'version', 'providerUpdatedAt', 'createdAt', 'updatedAt', 'replayed'],
          properties: {
            refundId: { type: 'string', pattern: '^ref_[A-Za-z0-9]{26}$' },
            paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
            orderId: { type: 'string', pattern: '^ord_[A-Za-z0-9_-]{1,90}$' },
            amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            capturedAmountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            status: { type: 'string', enum: ['REQUESTED', 'PENDING', 'SUCCEEDED', 'FAILED', 'REVIEW', 'RECONCILIATION_REQUIRED'] },
            reason: { type: ['string', 'null'], maxLength: 255 },
            version: { type: 'integer', minimum: 1 },
            providerUpdatedAt: { type: ['string', 'null'], format: 'date-time' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
            replayed: { type: 'boolean' },
          },
        },
        requestId: { type: 'string', pattern: '^req_[A-Za-z0-9_-]{1,123}$' },
      },
    };
    return [
      '    post:',
      '      tags: [Commerce]',
      '      summary: Create a full or partial refund for an owned payment',
      '      description: W01 authorizes the own-Payment permission. W07 verifies D1-04 ownership and Hyperswitch amount_received, reserves a stable refund ID, and waits for a signed webhook to confirm the final refund state.',
      '      operationId: postPaymentsRefunds',
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION_AND_SECRETS',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      '      parameters:',
      "        - $ref: '#/components/parameters/IdempotencyKeyRequired'",
      '      requestBody:',
      '        required: true',
      '        content:',
      '          application/json:',
      '            schema: ' + JSON.stringify(requestSchema),
      '      responses:',
      "        '202':",
      '          description: Refund submitted or awaiting signed provider confirmation.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '200':",
      '          description: Idempotent replay of a finalized refund.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '404': { $ref: '#/components/responses/NotFound' }",
      "        '409': { $ref: '#/components/responses/InvalidState' }",
      "        '428': { $ref: '#/components/responses/PreconditionRequired' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  if (method === 'GET' && Object.prototype.hasOwnProperty.call(itemSchemas, operationId)) {
    return [
      '    get:',
      '      tags: [Commerce]',
      "      summary: " + methods[operationId],
      '      operationId: ' + operationId,
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      ...listParameters,
      '      responses:',
      "        '200':",
      '          description: Customer-owned records returned using bounded keyset pagination.',
      '          headers:',
      '            Cache-Control:',
      '              schema: { type: string, const: no-store }',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(envelope(itemSchemas[operationId])),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  return null;
}

function replaceExistingOpenApiOperation(raw, rawPath, method, methodBlock) {
  const lines = raw.split('\n');
  const pathHeader = '  ' + rawPath + ':';
  const pathStart = lines.findIndex((line) => line === pathHeader);
  if (pathStart < 0) return null;
  const pathEnd = lines.findIndex((line, index) => index > pathStart && ((line.startsWith('  /') && line.endsWith(':')) || line === 'components:'));
  const effectivePathEnd = pathEnd < 0 ? lines.length : pathEnd;
  const methodHeader = '    ' + String(method).toLowerCase() + ':';
  const methodStart = lines.findIndex((line, index) => index > pathStart && index < effectivePathEnd && line === methodHeader);
  if (methodStart < 0) return null;
  const methodHeaders = new Set(['    get:', '    post:', '    put:', '    patch:', '    delete:', '    head:', '    options:', '    trace:']);
  let methodEnd = effectivePathEnd;
  for (let index = methodStart + 1; index < effectivePathEnd; index += 1) {
    if (methodHeaders.has(lines[index])) { methodEnd = index; break; }
  }
  return [...lines.slice(0, methodStart), ...methodBlock.split('\n'), ...lines.slice(methodEnd)].join('\n');
}

function insertIntoExistingPath(raw, rawPath, methodBlocks) {
  let next = raw;
  for (const methodBlock of methodBlocks) {
    const lines = next.split('\n');
    const pathHeader = '  ' + rawPath + ':';
    const pathStart = lines.findIndex((line) => line === pathHeader);
    if (pathStart < 0) return null;
    let pathEnd = lines.length;
    for (let index = pathStart + 1; index < lines.length; index += 1) {
      if ((lines[index].startsWith('  /') && lines[index].endsWith(':')) || lines[index] === 'components:') { pathEnd = index; break; }
    }
    next = [...lines.slice(0, pathEnd), '', ...methodBlock.split('\n'), ...lines.slice(pathEnd)].join('\n');
  }
  return next;
}

function addOpenApiOperations(raw, missing) {
  if (!missing.length) return { raw, added: 0 };
  let next = raw;
  let added = 0;
  const existingOperations = parseOpenApi(next);
  const existingKeys = new Set(existingOperations.map((item) => operationKey(item.method, item.path)));
  const grouped = new Map();
  for (const operation of missing) {
    const key = operationKey(operation.method, operation.path);
    if (existingKeys.has(key)) continue;
    const rawPath = openapiPathFromCanonical(operation.path);
    if (!grouped.has(rawPath)) grouped.set(rawPath, []);
    grouped.get(rawPath).push(operation);
  }
  const newPaths = [];
  for (const [rawPath, operations] of [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    operations.sort((left, right) => left.method.localeCompare(right.method));
    const methodBlocks = operations.map((operation) => buildOpenApiOperation(operation));
    if (next.split('\n').includes('  ' + rawPath + ':')) {
      const changed = insertIntoExistingPath(next, rawPath, methodBlocks);
      if (changed !== null) { next = changed; added += operations.length; }
    } else {
      newPaths.push('  ' + rawPath + ':\n' + methodBlocks.join('\n\n'));
      added += operations.length;
    }
  }
  if (newPaths.length) {
    const marker = '\ncomponents:\n';
    const index = next.indexOf(marker);
    if (index < 0) throw new Error('canonical OpenAPI components marker not found');
    next = next.slice(0, index) + '\n' + newPaths.join('\n\n') + '\n' + next.slice(index);
  }
  return { raw: next, added };
}
function ensureDiscoveryDraftPathParameters(raw) {
  const lines = raw.split(/\r?\n/);
  const insertions = [];
  const methodLine = /^    (get|post|put|patch|delete|head|options|trace):\s*$/i;
  const pathLine = /^  (\/[^:#]+):\s*$/;
  const lowerFirst = (value) => value.charAt(0).toLowerCase() + value.slice(1);
  const parameterRefName = (line) => {
    const match = line.match(/#\/components\/parameters\/([A-Za-z0-9_-]+)/);
    return match ? lowerFirst(match[1]) : null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const pathMatch = lines[index].match(pathLine);
    if (!pathMatch) continue;
    const rawPath = pathMatch[1];
    const expected = pathParameterNames(rawPath);
    if (!expected.length) continue;

    let pathEnd = lines.length;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (pathLine.test(lines[cursor]) || lines[cursor] === 'components:') {
        pathEnd = cursor;
        break;
      }
    }

    const pathItemBlock = lines.slice(index + 1, pathEnd);
    const pathParametersStart = pathItemBlock.findIndex((line) => line === '    parameters:');
    const pathParameterNamesSet = new Set();
    if (pathParametersStart >= 0) {
      for (let cursor = pathParametersStart + 1; cursor < pathItemBlock.length; cursor += 1) {
        if (/^    [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(pathItemBlock[cursor])) break;
        const nameMatch = pathItemBlock[cursor].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
        if (nameMatch) pathParameterNamesSet.add(nameMatch[1]);
        const referenceName = parameterRefName(pathItemBlock[cursor]);
        if (referenceName) pathParameterNamesSet.add(referenceName);
      }
    }

    for (let cursor = index + 1; cursor < pathEnd; cursor += 1) {
      if (!methodLine.test(lines[cursor])) continue;
      let operationEnd = cursor + 1;
      while (operationEnd < pathEnd && !methodLine.test(lines[operationEnd])) operationEnd += 1;
      const operation = lines.slice(cursor, operationEnd);
      if (!operation.some((line) => /^\s*x-luckread-contract-status:\s*DISCOVERY_DRAFT\s*$/.test(line))) {
        cursor = operationEnd - 1;
        continue;
      }

      const parametersStart = operation.findIndex((line) => line === '      parameters:');
      let parametersEnd = operation.length;
      const existing = new Set(pathParameterNamesSet);
      if (parametersStart >= 0) {
        parametersEnd = operation.findIndex((line, offset) => offset > parametersStart && /^      [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(line));
        if (parametersEnd < 0) parametersEnd = operation.length;
        for (let offset = parametersStart + 1; offset < parametersEnd; offset += 1) {
          const nameMatch = operation[offset].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
          if (nameMatch) existing.add(nameMatch[1]);
          const referenceName = parameterRefName(operation[offset]);
          if (referenceName) existing.add(referenceName);
        }
      }

      const missing = expected.filter((name) => !existing.has(name));
      if (missing.length) {
        const parameterLines = [];
        if (parametersStart < 0) parameterLines.push('      parameters:');
        for (const name of missing) {
          parameterLines.push('        - name: ' + name);
          parameterLines.push('          in: path');
          parameterLines.push('          required: true');
          parameterLines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
        }
        const responseIndex = operation.findIndex((line) => line === '      responses:');
        const insertAt = parametersStart >= 0
          ? cursor + parametersEnd
          : cursor + (responseIndex >= 0 ? responseIndex : operation.length);
        insertions.push({ at: insertAt, lines: parameterLines });
      }
      cursor = operationEnd - 1;
    }
    index = pathEnd - 1;
  }

  for (const insertion of insertions.sort((left, right) => right.at - left.at)) {
    lines.splice(insertion.at, 0, ...insertion.lines);
  }
  return lines.join('\n');
}

function buildOpenApiOperation({ operationId, method, canonicalPath, domain }) {
  const commerceBlock = buildCommerceOpenApiOperation({ operationId, method });
  if (commerceBlock) return commerceBlock;
  const tagMap = {
    auth_identity: 'Auth',
    users_accounts: 'Users',
    content: 'Contents',
    media: 'Media',
    feed: 'Feed',
    interaction: 'Interactions',
    notification: 'Notifications',
    search_discovery: 'Search',
    creator_ip_mcn: 'Creators',
    subscription_entitlement_payment: 'Users',
    audit_compliance: 'Admin',
    analytics: 'Analytics',
    recommendation_realtime: 'Feed',
    open_platform: 'Developer',
  };
  const params = pathParameterNames(canonicalPath);
  const lines = [];
  lines.push(`    ${method.toLowerCase()}:`);
  lines.push(`      tags: [${tagMap[domain] ?? 'Contents'}]`);
  lines.push(`      summary: Discovery draft for ${method} ${canonicalPath}`);
  lines.push(`      operationId: ${operationId}`);
  lines.push('      x-luckread-contract-status: DISCOVERY_DRAFT');
  lines.push(`      x-luckread-source: ${inventoryPath}`);
  if (params.length) {
    lines.push('      parameters:');
    for (const name of params) {
      lines.push(`        - name: ${name}`);
      lines.push('          in: path');
      lines.push('          required: true');
      lines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
    }
  }
  lines.push('      responses:');
  lines.push('        default:');
  lines.push('          description: Discovery-only operation; detailed response contract remains to be closed.');
  return lines.join('\n');
}

const inventory = readJson(inventoryPath);
const domainPolicies = loadDomainPolicies();
const openapiRaw = fs.readFileSync(`${root}/${openapiPath}`, 'utf8');
const openapiOperations = parseOpenApi(openapiRaw);

const inventoryRecords = [];
for (const [domain, group] of Object.entries(inventory.domains ?? {})) {
  for (const raw of group.endpoint_groups ?? []) {
    const match = String(raw).match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/v1\/\S+)$/);
    if (!match) continue;
    inventoryRecords.push({ method: match[1], path: match[2], domain });
  }
}

const inventoryMap = new Map(inventoryRecords.map((x) => [operationKey(x.method, x.path), x]));
const openapiMap = new Map(openapiOperations.map((x) => [operationKey(x.method, x.path), x]));

let addedToInventory = 0;
for (const op of openapiOperations.sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)))) {
  const key = operationKey(op.method, op.path);
  if (inventoryMap.has(key)) continue;
  const domain = inferDomain(op.path, op.tags);
  if (!inventory.domains[domain]) inventory.domains[domain] = { required: true, endpoint_groups: [] };
  inventory.domains[domain].endpoint_groups.push(`${op.method} ${op.path}`);
  inventoryMap.set(key, { method: op.method, path: op.path, domain });
  addedToInventory += 1;
}
for (const group of Object.values(inventory.domains ?? {})) group.endpoint_groups = [...new Set(group.endpoint_groups)].sort();

const missingOpenApi = [];
for (const [key, record] of inventoryMap) {
  if (openapiMap.has(key)) continue;
  const separator = key.indexOf(' ');
  const method = key.slice(0, separator);
  const path = key.slice(separator + 1);
  const exactPolicy = domainPolicies.find((p) => operationKey(p.method, p.path) === key);
  const operationId = exactPolicy?.operationId ?? generatedOperationId(method, path);
  missingOpenApi.push({ operationId, method, path, domain: record.domain });
}

const { raw: openapiWithOperations, added: addedToOpenApi } = addOpenApiOperations(openapiRaw, missingOpenApi);
const openapiNext = ensureDiscoveryDraftPathParameters(openapiWithOperations);
if (openapiNext !== openapiRaw) fs.writeFileSync(`${root}/${openapiPath}`, openapiNext);



const effectiveOpenApi = parseOpenApi(openapiNext);
const effectiveByKey = new Map(effectiveOpenApi.map((x) => [operationKey(x.method, x.path), x]));

const requiredCommerceOperationIds = new Set([
  'postPaymentsRefunds',
  'getPaymentsHistory',
  'getPaymentsRefunds',
  'getBillingDocuments',
]);
for (const policy of domainPolicies.filter((item) => requiredCommerceOperationIds.has(item.operationId))) {
  const effective = effectiveByKey.get(operationKey(policy.method, policy.path));
  if (!effective || effective.operationId !== policy.operationId) {
    throw new Error(`commerce OpenAPI operation was not synchronized: ${policy.method} ${policy.path} (${policy.operationId})`);
  }
}

const existingPolicy = fs.existsSync(`${root}/${consolidatedPolicyPath}`) ? readJson(consolidatedPolicyPath) : { version: '1.0.0', operations: [] };
const existingPolicyById = new Map((existingPolicy.operations ?? []).map((x) => [x.operationId, x]));
const policyByMethodPath = new Map(domainPolicies.map((p) => [operationKey(p.method, p.path), p]));
const targetOperations = [...effectiveByKey.values()].sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)));
const usedIds = new Set();
const consolidatedOperations = [];

for (const op of targetOperations) {
  const key = operationKey(op.method, op.path);
  const source = policyByMethodPath.get(key);
  const existing = existingPolicyById.get(op.operationId) ?? (source?.operationId ? existingPolicyById.get(source.operationId) : null);
  let operationId = op.operationId;
  while (usedIds.has(operationId)) operationId = `${operationId}Op`;
  usedIds.add(operationId);

  if (existing) {
    const merged = { ...existing, operationId };
    if (source?.__source === `${apiDir}/commerce-operation-policy.v1.json`) {
      const method = String(op.method).toUpperCase();
      const authorization = source.authorization;
      merged.auth = {
        mode: authorization?.required === false ? 'public' : 'permission',
      };
      merged.permissions = authorization?.permission ? [authorization.permission] : [];
      merged.auditRequired = method !== 'GET' && method !== 'HEAD';
      merged.idempotencyRequired = source.idempotency?.required === true;
      merged.optimisticLockRequired = source.retry?.requiresOptimisticConcurrency === true;
      merged['x-luckread-contract-status'] = source.status ?? merged['x-luckread-contract-status'] ?? 'DISCOVERY_DRAFT';
      merged['x-luckread-source'] = source.__source ?? merged['x-luckread-source'] ?? inventoryPath;
    }
    consolidatedOperations.push(merged);
    continue;
  }

  const authorization = source?.authorization;
  const retry = source?.retry;
  const idempotency = source?.idempotency;
  const stateful = source?.stateMachine?.required === true || operationId === 'transitionAccountState' || operationId === 'transitionContentState';
  let stateMachine = 'none';
  if (operationId === 'transitionAccountState' || /account-state/i.test(op.path)) stateMachine = 'account';
  else if (stateful) stateMachine = 'content';

  const method = String(op.method).toUpperCase();
  const authMode = authorization?.required === false ? 'public' : stateMachine !== 'none' ? 'state-machine' : 'permission';
  const permissions = authorization?.permission ? [authorization.permission] : [];
  consolidatedOperations.push({
    operationId,
    auth: { mode: authMode },
    permissions,
    auditRequired: method !== 'GET' && method !== 'HEAD',
    optimisticLockRequired: retry?.requiresOptimisticConcurrency === true,
    idempotencyRequired: idempotency?.required === true,
    stateMachine,
    'x-luckread-contract-status': source?.status ?? 'DISCOVERY_DRAFT',
    'x-luckread-source': source?.__source ?? inventoryPath,
  });
}

for (const operationId of requiredCommerceOperationIds) {
  if (!consolidatedOperations.some((item) =>
    item.operationId === operationId &&
    item['x-luckread-contract-status'] === 'CONTRACTED_PARTIAL'
  )) {
    throw new Error(`commerce consolidated operation policy was not synchronized: ${operationId}`);
  }
}

writeJson(inventoryPath, inventory);
writeJson(consolidatedPolicyPath, { ...existingPolicy, version: existingPolicy.version ?? '1.0.0', operations: consolidatedOperations });

console.log(JSON.stringify({
  status: 'SYNCHRONIZED_DRAFT',
  openapiOperations: effectiveOpenApi.length,
  inventoryOperations: inventoryMap.size,
  addedToInventory,
  addedToOpenApi,
  consolidatedPolicyOperations: consolidatedOperations.length,
  remainingInventoryWithoutOpenApi: inventoryMap.size - effectiveOpenApi.length,
}, null, 2));
 }",
      '        - name: buyerMarketCode',
      '          in: query',
      '          required: true',
      '          description: Buyer-declared billing country with optional region; not proof of residence or tax residence.',
      "          schema: { type: string, maxLength: 11, pattern: '^[A-Z]{2}(-[A-Z0-9]{1,8})?
    const requestSchema = {
      type: 'object', additionalProperties: false,
      required: ['paymentId', 'amountMinor', 'currency'],
      properties: {
        paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
        amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        reason: { type: 'string', maxLength: 255 },
      },
    };
    const responseSchema = {
      type: 'object', additionalProperties: false,
      required: ['data', 'requestId'],
      properties: {
        data: {
          type: 'object', additionalProperties: false,
          required: ['refundId', 'paymentId', 'orderId', 'amountMinor', 'capturedAmountMinor', 'currency', 'status', 'reason', 'version', 'providerUpdatedAt', 'createdAt', 'updatedAt', 'replayed'],
          properties: {
            refundId: { type: 'string', pattern: '^ref_[A-Za-z0-9]{26}$' },
            paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
            orderId: { type: 'string', pattern: '^ord_[A-Za-z0-9_-]{1,90}$' },
            amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            capturedAmountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            status: { type: 'string', enum: ['REQUESTED', 'PENDING', 'SUCCEEDED', 'FAILED', 'REVIEW', 'RECONCILIATION_REQUIRED'] },
            reason: { type: ['string', 'null'], maxLength: 255 },
            version: { type: 'integer', minimum: 1 },
            providerUpdatedAt: { type: ['string', 'null'], format: 'date-time' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
            replayed: { type: 'boolean' },
          },
        },
        requestId: { type: 'string', pattern: '^req_[A-Za-z0-9_-]{1,123}$' },
      },
    };
    return [
      '    post:',
      '      tags: [Commerce]',
      '      summary: Create a full or partial refund for an owned payment',
      '      description: W01 authorizes the own-Payment permission. W07 verifies D1-04 ownership and Hyperswitch amount_received, reserves a stable refund ID, and waits for a signed webhook to confirm the final refund state.',
      '      operationId: postPaymentsRefunds',
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION_AND_SECRETS',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      '      parameters:',
      "        - $ref: '#/components/parameters/IdempotencyKeyRequired'",
      '      requestBody:',
      '        required: true',
      '        content:',
      '          application/json:',
      '            schema: ' + JSON.stringify(requestSchema),
      '      responses:',
      "        '202':",
      '          description: Refund submitted or awaiting signed provider confirmation.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '200':",
      '          description: Idempotent replay of a finalized refund.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '404': { $ref: '#/components/responses/NotFound' }",
      "        '409': { $ref: '#/components/responses/InvalidState' }",
      "        '428': { $ref: '#/components/responses/PreconditionRequired' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  if (method === 'GET' && Object.prototype.hasOwnProperty.call(itemSchemas, operationId)) {
    return [
      '    get:',
      '      tags: [Commerce]',
      "      summary: " + methods[operationId],
      '      operationId: ' + operationId,
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      ...listParameters,
      '      responses:',
      "        '200':",
      '          description: Customer-owned records returned using bounded keyset pagination.',
      '          headers:',
      '            Cache-Control:',
      '              schema: { type: string, const: no-store }',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(envelope(itemSchemas[operationId])),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  return null;
}

function replaceExistingOpenApiOperation(raw, rawPath, method, methodBlock) {
  const lines = raw.split('\n');
  const pathHeader = '  ' + rawPath + ':';
  const pathStart = lines.findIndex((line) => line === pathHeader);
  if (pathStart < 0) return null;
  const pathEnd = lines.findIndex((line, index) => index > pathStart && ((line.startsWith('  /') && line.endsWith(':')) || line === 'components:'));
  const effectivePathEnd = pathEnd < 0 ? lines.length : pathEnd;
  const methodHeader = '    ' + String(method).toLowerCase() + ':';
  const methodStart = lines.findIndex((line, index) => index > pathStart && index < effectivePathEnd && line === methodHeader);
  if (methodStart < 0) return null;
  const methodHeaders = new Set(['    get:', '    post:', '    put:', '    patch:', '    delete:', '    head:', '    options:', '    trace:']);
  let methodEnd = effectivePathEnd;
  for (let index = methodStart + 1; index < effectivePathEnd; index += 1) {
    if (methodHeaders.has(lines[index])) { methodEnd = index; break; }
  }
  return [...lines.slice(0, methodStart), ...methodBlock.split('\n'), ...lines.slice(methodEnd)].join('\n');
}

function insertIntoExistingPath(raw, rawPath, methodBlocks) {
  let next = raw;
  for (const methodBlock of methodBlocks) {
    const lines = next.split('\n');
    const pathHeader = '  ' + rawPath + ':';
    const pathStart = lines.findIndex((line) => line === pathHeader);
    if (pathStart < 0) return null;
    let pathEnd = lines.length;
    for (let index = pathStart + 1; index < lines.length; index += 1) {
      if ((lines[index].startsWith('  /') && lines[index].endsWith(':')) || lines[index] === 'components:') { pathEnd = index; break; }
    }
    next = [...lines.slice(0, pathEnd), '', ...methodBlock.split('\n'), ...lines.slice(pathEnd)].join('\n');
  }
  return next;
}

function addOpenApiOperations(raw, missing) {
  if (!missing.length) return { raw, added: 0 };
  let next = raw;
  let added = 0;
  const existingOperations = parseOpenApi(next);
  const existingKeys = new Set(existingOperations.map((item) => operationKey(item.method, item.path)));
  const grouped = new Map();
  for (const operation of missing) {
    const key = operationKey(operation.method, operation.path);
    if (existingKeys.has(key)) continue;
    const rawPath = openapiPathFromCanonical(operation.path);
    if (!grouped.has(rawPath)) grouped.set(rawPath, []);
    grouped.get(rawPath).push(operation);
  }
  const newPaths = [];
  for (const [rawPath, operations] of [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    operations.sort((left, right) => left.method.localeCompare(right.method));
    const methodBlocks = operations.map((operation) => buildOpenApiOperation(operation));
    if (next.split('\n').includes('  ' + rawPath + ':')) {
      const changed = insertIntoExistingPath(next, rawPath, methodBlocks);
      if (changed !== null) { next = changed; added += operations.length; }
    } else {
      newPaths.push('  ' + rawPath + ':\n' + methodBlocks.join('\n\n'));
      added += operations.length;
    }
  }
  if (newPaths.length) {
    const marker = '\ncomponents:\n';
    const index = next.indexOf(marker);
    if (index < 0) throw new Error('canonical OpenAPI components marker not found');
    next = next.slice(0, index) + '\n' + newPaths.join('\n\n') + '\n' + next.slice(index);
  }
  return { raw: next, added };
}
function ensureDiscoveryDraftPathParameters(raw) {
  const lines = raw.split(/\r?\n/);
  const insertions = [];
  const methodLine = /^    (get|post|put|patch|delete|head|options|trace):\s*$/i;
  const pathLine = /^  (\/[^:#]+):\s*$/;
  const lowerFirst = (value) => value.charAt(0).toLowerCase() + value.slice(1);
  const parameterRefName = (line) => {
    const match = line.match(/#\/components\/parameters\/([A-Za-z0-9_-]+)/);
    return match ? lowerFirst(match[1]) : null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const pathMatch = lines[index].match(pathLine);
    if (!pathMatch) continue;
    const rawPath = pathMatch[1];
    const expected = pathParameterNames(rawPath);
    if (!expected.length) continue;

    let pathEnd = lines.length;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (pathLine.test(lines[cursor]) || lines[cursor] === 'components:') {
        pathEnd = cursor;
        break;
      }
    }

    const pathItemBlock = lines.slice(index + 1, pathEnd);
    const pathParametersStart = pathItemBlock.findIndex((line) => line === '    parameters:');
    const pathParameterNamesSet = new Set();
    if (pathParametersStart >= 0) {
      for (let cursor = pathParametersStart + 1; cursor < pathItemBlock.length; cursor += 1) {
        if (/^    [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(pathItemBlock[cursor])) break;
        const nameMatch = pathItemBlock[cursor].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
        if (nameMatch) pathParameterNamesSet.add(nameMatch[1]);
        const referenceName = parameterRefName(pathItemBlock[cursor]);
        if (referenceName) pathParameterNamesSet.add(referenceName);
      }
    }

    for (let cursor = index + 1; cursor < pathEnd; cursor += 1) {
      if (!methodLine.test(lines[cursor])) continue;
      let operationEnd = cursor + 1;
      while (operationEnd < pathEnd && !methodLine.test(lines[operationEnd])) operationEnd += 1;
      const operation = lines.slice(cursor, operationEnd);
      if (!operation.some((line) => /^\s*x-luckread-contract-status:\s*DISCOVERY_DRAFT\s*$/.test(line))) {
        cursor = operationEnd - 1;
        continue;
      }

      const parametersStart = operation.findIndex((line) => line === '      parameters:');
      let parametersEnd = operation.length;
      const existing = new Set(pathParameterNamesSet);
      if (parametersStart >= 0) {
        parametersEnd = operation.findIndex((line, offset) => offset > parametersStart && /^      [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(line));
        if (parametersEnd < 0) parametersEnd = operation.length;
        for (let offset = parametersStart + 1; offset < parametersEnd; offset += 1) {
          const nameMatch = operation[offset].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
          if (nameMatch) existing.add(nameMatch[1]);
          const referenceName = parameterRefName(operation[offset]);
          if (referenceName) existing.add(referenceName);
        }
      }

      const missing = expected.filter((name) => !existing.has(name));
      if (missing.length) {
        const parameterLines = [];
        if (parametersStart < 0) parameterLines.push('      parameters:');
        for (const name of missing) {
          parameterLines.push('        - name: ' + name);
          parameterLines.push('          in: path');
          parameterLines.push('          required: true');
          parameterLines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
        }
        const responseIndex = operation.findIndex((line) => line === '      responses:');
        const insertAt = parametersStart >= 0
          ? cursor + parametersEnd
          : cursor + (responseIndex >= 0 ? responseIndex : operation.length);
        insertions.push({ at: insertAt, lines: parameterLines });
      }
      cursor = operationEnd - 1;
    }
    index = pathEnd - 1;
  }

  for (const insertion of insertions.sort((left, right) => right.at - left.at)) {
    lines.splice(insertion.at, 0, ...insertion.lines);
  }
  return lines.join('\n');
}

function buildOpenApiOperation({ operationId, method, canonicalPath, domain }) {
  const commerceBlock = buildCommerceOpenApiOperation({ operationId, method });
  if (commerceBlock) return commerceBlock;
  const tagMap = {
    auth_identity: 'Auth',
    users_accounts: 'Users',
    content: 'Contents',
    media: 'Media',
    feed: 'Feed',
    interaction: 'Interactions',
    notification: 'Notifications',
    search_discovery: 'Search',
    creator_ip_mcn: 'Creators',
    subscription_entitlement_payment: 'Users',
    audit_compliance: 'Admin',
    analytics: 'Analytics',
    recommendation_realtime: 'Feed',
    open_platform: 'Developer',
  };
  const params = pathParameterNames(canonicalPath);
  const lines = [];
  lines.push(`    ${method.toLowerCase()}:`);
  lines.push(`      tags: [${tagMap[domain] ?? 'Contents'}]`);
  lines.push(`      summary: Discovery draft for ${method} ${canonicalPath}`);
  lines.push(`      operationId: ${operationId}`);
  lines.push('      x-luckread-contract-status: DISCOVERY_DRAFT');
  lines.push(`      x-luckread-source: ${inventoryPath}`);
  if (params.length) {
    lines.push('      parameters:');
    for (const name of params) {
      lines.push(`        - name: ${name}`);
      lines.push('          in: path');
      lines.push('          required: true');
      lines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
    }
  }
  lines.push('      responses:');
  lines.push('        default:');
  lines.push('          description: Discovery-only operation; detailed response contract remains to be closed.');
  return lines.join('\n');
}

const inventory = readJson(inventoryPath);
const domainPolicies = loadDomainPolicies();
const openapiRaw = fs.readFileSync(`${root}/${openapiPath}`, 'utf8');
const openapiOperations = parseOpenApi(openapiRaw);

const inventoryRecords = [];
for (const [domain, group] of Object.entries(inventory.domains ?? {})) {
  for (const raw of group.endpoint_groups ?? []) {
    const match = String(raw).match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/v1\/\S+)$/);
    if (!match) continue;
    inventoryRecords.push({ method: match[1], path: match[2], domain });
  }
}

const inventoryMap = new Map(inventoryRecords.map((x) => [operationKey(x.method, x.path), x]));
const openapiMap = new Map(openapiOperations.map((x) => [operationKey(x.method, x.path), x]));

let addedToInventory = 0;
for (const op of openapiOperations.sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)))) {
  const key = operationKey(op.method, op.path);
  if (inventoryMap.has(key)) continue;
  const domain = inferDomain(op.path, op.tags);
  if (!inventory.domains[domain]) inventory.domains[domain] = { required: true, endpoint_groups: [] };
  inventory.domains[domain].endpoint_groups.push(`${op.method} ${op.path}`);
  inventoryMap.set(key, { method: op.method, path: op.path, domain });
  addedToInventory += 1;
}
for (const group of Object.values(inventory.domains ?? {})) group.endpoint_groups = [...new Set(group.endpoint_groups)].sort();

const missingOpenApi = [];
for (const [key, record] of inventoryMap) {
  if (openapiMap.has(key)) continue;
  const separator = key.indexOf(' ');
  const method = key.slice(0, separator);
  const path = key.slice(separator + 1);
  const exactPolicy = domainPolicies.find((p) => operationKey(p.method, p.path) === key);
  const operationId = exactPolicy?.operationId ?? generatedOperationId(method, path);
  missingOpenApi.push({ operationId, method, path, domain: record.domain });
}

const { raw: openapiWithOperations, added: addedToOpenApi } = addOpenApiOperations(openapiRaw, missingOpenApi);
const openapiNext = ensureDiscoveryDraftPathParameters(openapiWithOperations);
if (openapiNext !== openapiRaw) fs.writeFileSync(`${root}/${openapiPath}`, openapiNext);



const effectiveOpenApi = parseOpenApi(openapiNext);
const effectiveByKey = new Map(effectiveOpenApi.map((x) => [operationKey(x.method, x.path), x]));

const requiredCommerceOperationIds = new Set([
  'postPaymentsRefunds',
  'getPaymentsHistory',
  'getPaymentsRefunds',
  'getBillingDocuments',
]);
for (const policy of domainPolicies.filter((item) => requiredCommerceOperationIds.has(item.operationId))) {
  const effective = effectiveByKey.get(operationKey(policy.method, policy.path));
  if (!effective || effective.operationId !== policy.operationId) {
    throw new Error(`commerce OpenAPI operation was not synchronized: ${policy.method} ${policy.path} (${policy.operationId})`);
  }
}

const existingPolicy = fs.existsSync(`${root}/${consolidatedPolicyPath}`) ? readJson(consolidatedPolicyPath) : { version: '1.0.0', operations: [] };
const existingPolicyById = new Map((existingPolicy.operations ?? []).map((x) => [x.operationId, x]));
const policyByMethodPath = new Map(domainPolicies.map((p) => [operationKey(p.method, p.path), p]));
const targetOperations = [...effectiveByKey.values()].sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)));
const usedIds = new Set();
const consolidatedOperations = [];

for (const op of targetOperations) {
  const key = operationKey(op.method, op.path);
  const source = policyByMethodPath.get(key);
  const existing = existingPolicyById.get(op.operationId) ?? (source?.operationId ? existingPolicyById.get(source.operationId) : null);
  let operationId = op.operationId;
  while (usedIds.has(operationId)) operationId = `${operationId}Op`;
  usedIds.add(operationId);

  if (existing) {
    const merged = { ...existing, operationId };
    if (source?.__source === `${apiDir}/commerce-operation-policy.v1.json`) {
      const method = String(op.method).toUpperCase();
      const authorization = source.authorization;
      merged.auth = {
        mode: authorization?.required === false ? 'public' : 'permission',
      };
      merged.permissions = authorization?.permission ? [authorization.permission] : [];
      merged.auditRequired = method !== 'GET' && method !== 'HEAD';
      merged.idempotencyRequired = source.idempotency?.required === true;
      merged.optimisticLockRequired = source.retry?.requiresOptimisticConcurrency === true;
      merged['x-luckread-contract-status'] = source.status ?? merged['x-luckread-contract-status'] ?? 'DISCOVERY_DRAFT';
      merged['x-luckread-source'] = source.__source ?? merged['x-luckread-source'] ?? inventoryPath;
    }
    consolidatedOperations.push(merged);
    continue;
  }

  const authorization = source?.authorization;
  const retry = source?.retry;
  const idempotency = source?.idempotency;
  const stateful = source?.stateMachine?.required === true || operationId === 'transitionAccountState' || operationId === 'transitionContentState';
  let stateMachine = 'none';
  if (operationId === 'transitionAccountState' || /account-state/i.test(op.path)) stateMachine = 'account';
  else if (stateful) stateMachine = 'content';

  const method = String(op.method).toUpperCase();
  const authMode = authorization?.required === false ? 'public' : stateMachine !== 'none' ? 'state-machine' : 'permission';
  const permissions = authorization?.permission ? [authorization.permission] : [];
  consolidatedOperations.push({
    operationId,
    auth: { mode: authMode },
    permissions,
    auditRequired: method !== 'GET' && method !== 'HEAD',
    optimisticLockRequired: retry?.requiresOptimisticConcurrency === true,
    idempotencyRequired: idempotency?.required === true,
    stateMachine,
    'x-luckread-contract-status': source?.status ?? 'DISCOVERY_DRAFT',
    'x-luckread-source': source?.__source ?? inventoryPath,
  });
}

for (const operationId of requiredCommerceOperationIds) {
  if (!consolidatedOperations.some((item) =>
    item.operationId === operationId &&
    item['x-luckread-contract-status'] === 'CONTRACTED_PARTIAL'
  )) {
    throw new Error(`commerce consolidated operation policy was not synchronized: ${operationId}`);
  }
}

writeJson(inventoryPath, inventory);
writeJson(consolidatedPolicyPath, { ...existingPolicy, version: existingPolicy.version ?? '1.0.0', operations: consolidatedOperations });

console.log(JSON.stringify({
  status: 'SYNCHRONIZED_DRAFT',
  openapiOperations: effectiveOpenApi.length,
  inventoryOperations: inventoryMap.size,
  addedToInventory,
  addedToOpenApi,
  consolidatedPolicyOperations: consolidatedOperations.length,
  remainingInventoryWithoutOpenApi: inventoryMap.size - effectiveOpenApi.length,
}, null, 2));
 }",
      '      responses:',
      "        '200':",
      '          description: Current market eligibility was verified; this does not reserve or guarantee a future order.',
      '          headers:',
      '            Cache-Control:',
      '              schema: { type: string, const: no-store }',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '404': { $ref: '#/components/responses/NotFound' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\\n');
  }
  if (operationId === 'postPaymentsRefunds' && method === 'POST') {
    const requestSchema = {
      type: 'object', additionalProperties: false,
      required: ['paymentId', 'amountMinor', 'currency'],
      properties: {
        paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
        amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' },
        reason: { type: 'string', maxLength: 255 },
      },
    };
    const responseSchema = {
      type: 'object', additionalProperties: false,
      required: ['data', 'requestId'],
      properties: {
        data: {
          type: 'object', additionalProperties: false,
          required: ['refundId', 'paymentId', 'orderId', 'amountMinor', 'capturedAmountMinor', 'currency', 'status', 'reason', 'version', 'providerUpdatedAt', 'createdAt', 'updatedAt', 'replayed'],
          properties: {
            refundId: { type: 'string', pattern: '^ref_[A-Za-z0-9]{26}$' },
            paymentId: { type: 'string', pattern: '^pay_[A-Za-z0-9]{26}$' },
            orderId: { type: 'string', pattern: '^ord_[A-Za-z0-9_-]{1,90}$' },
            amountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            capturedAmountMinor: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
            currency: { type: 'string', pattern: '^[A-Z]{3}$' },
            status: { type: 'string', enum: ['REQUESTED', 'PENDING', 'SUCCEEDED', 'FAILED', 'REVIEW', 'RECONCILIATION_REQUIRED'] },
            reason: { type: ['string', 'null'], maxLength: 255 },
            version: { type: 'integer', minimum: 1 },
            providerUpdatedAt: { type: ['string', 'null'], format: 'date-time' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
            replayed: { type: 'boolean' },
          },
        },
        requestId: { type: 'string', pattern: '^req_[A-Za-z0-9_-]{1,123}$' },
      },
    };
    return [
      '    post:',
      '      tags: [Commerce]',
      '      summary: Create a full or partial refund for an owned payment',
      '      description: W01 authorizes the own-Payment permission. W07 verifies D1-04 ownership and Hyperswitch amount_received, reserves a stable refund ID, and waits for a signed webhook to confirm the final refund state.',
      '      operationId: postPaymentsRefunds',
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION_AND_SECRETS',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      '      parameters:',
      "        - $ref: '#/components/parameters/IdempotencyKeyRequired'",
      '      requestBody:',
      '        required: true',
      '        content:',
      '          application/json:',
      '            schema: ' + JSON.stringify(requestSchema),
      '      responses:',
      "        '202':",
      '          description: Refund submitted or awaiting signed provider confirmation.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '200':",
      '          description: Idempotent replay of a finalized refund.',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(responseSchema),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '404': { $ref: '#/components/responses/NotFound' }",
      "        '409': { $ref: '#/components/responses/InvalidState' }",
      "        '428': { $ref: '#/components/responses/PreconditionRequired' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  if (method === 'GET' && Object.prototype.hasOwnProperty.call(itemSchemas, operationId)) {
    return [
      '    get:',
      '      tags: [Commerce]',
      "      summary: " + methods[operationId],
      '      operationId: ' + operationId,
      '      x-luckread-contract-status: CONTRACTED_PARTIAL',
      '      x-luckread-runtime-status: IMPLEMENTED_SOURCE_ONLY_PENDING_D1_04_MIGRATION',
      '      x-luckread-source: contracts/api/commerce-operation-policy.v1.json',
      ...security,
      ...listParameters,
      '      responses:',
      "        '200':",
      '          description: Customer-owned records returned using bounded keyset pagination.',
      '          headers:',
      '            Cache-Control:',
      '              schema: { type: string, const: no-store }',
      '          content:',
      '            application/json:',
      '              schema: ' + JSON.stringify(envelope(itemSchemas[operationId])),
      "        '400': { $ref: '#/components/responses/ValidationFailed' }",
      "        '401': { $ref: '#/components/responses/Unauthenticated' }",
      "        '403': { $ref: '#/components/responses/PermissionDenied' }",
      "        '429': { $ref: '#/components/responses/RateLimited' }",
      "        '503': { $ref: '#/components/responses/ServiceUnavailable' }",
    ].join('\n');
  }
  return null;
}

function replaceExistingOpenApiOperation(raw, rawPath, method, methodBlock) {
  const lines = raw.split('\n');
  const pathHeader = '  ' + rawPath + ':';
  const pathStart = lines.findIndex((line) => line === pathHeader);
  if (pathStart < 0) return null;
  const pathEnd = lines.findIndex((line, index) => index > pathStart && ((line.startsWith('  /') && line.endsWith(':')) || line === 'components:'));
  const effectivePathEnd = pathEnd < 0 ? lines.length : pathEnd;
  const methodHeader = '    ' + String(method).toLowerCase() + ':';
  const methodStart = lines.findIndex((line, index) => index > pathStart && index < effectivePathEnd && line === methodHeader);
  if (methodStart < 0) return null;
  const methodHeaders = new Set(['    get:', '    post:', '    put:', '    patch:', '    delete:', '    head:', '    options:', '    trace:']);
  let methodEnd = effectivePathEnd;
  for (let index = methodStart + 1; index < effectivePathEnd; index += 1) {
    if (methodHeaders.has(lines[index])) { methodEnd = index; break; }
  }
  return [...lines.slice(0, methodStart), ...methodBlock.split('\n'), ...lines.slice(methodEnd)].join('\n');
}

function insertIntoExistingPath(raw, rawPath, methodBlocks) {
  let next = raw;
  for (const methodBlock of methodBlocks) {
    const lines = next.split('\n');
    const pathHeader = '  ' + rawPath + ':';
    const pathStart = lines.findIndex((line) => line === pathHeader);
    if (pathStart < 0) return null;
    let pathEnd = lines.length;
    for (let index = pathStart + 1; index < lines.length; index += 1) {
      if ((lines[index].startsWith('  /') && lines[index].endsWith(':')) || lines[index] === 'components:') { pathEnd = index; break; }
    }
    next = [...lines.slice(0, pathEnd), '', ...methodBlock.split('\n'), ...lines.slice(pathEnd)].join('\n');
  }
  return next;
}

function addOpenApiOperations(raw, missing) {
  if (!missing.length) return { raw, added: 0 };
  let next = raw;
  let added = 0;
  const existingOperations = parseOpenApi(next);
  const existingKeys = new Set(existingOperations.map((item) => operationKey(item.method, item.path)));
  const grouped = new Map();
  for (const operation of missing) {
    const key = operationKey(operation.method, operation.path);
    if (existingKeys.has(key)) continue;
    const rawPath = openapiPathFromCanonical(operation.path);
    if (!grouped.has(rawPath)) grouped.set(rawPath, []);
    grouped.get(rawPath).push(operation);
  }
  const newPaths = [];
  for (const [rawPath, operations] of [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    operations.sort((left, right) => left.method.localeCompare(right.method));
    const methodBlocks = operations.map((operation) => buildOpenApiOperation(operation));
    if (next.split('\n').includes('  ' + rawPath + ':')) {
      const changed = insertIntoExistingPath(next, rawPath, methodBlocks);
      if (changed !== null) { next = changed; added += operations.length; }
    } else {
      newPaths.push('  ' + rawPath + ':\n' + methodBlocks.join('\n\n'));
      added += operations.length;
    }
  }
  if (newPaths.length) {
    const marker = '\ncomponents:\n';
    const index = next.indexOf(marker);
    if (index < 0) throw new Error('canonical OpenAPI components marker not found');
    next = next.slice(0, index) + '\n' + newPaths.join('\n\n') + '\n' + next.slice(index);
  }
  return { raw: next, added };
}
function ensureDiscoveryDraftPathParameters(raw) {
  const lines = raw.split(/\r?\n/);
  const insertions = [];
  const methodLine = /^    (get|post|put|patch|delete|head|options|trace):\s*$/i;
  const pathLine = /^  (\/[^:#]+):\s*$/;
  const lowerFirst = (value) => value.charAt(0).toLowerCase() + value.slice(1);
  const parameterRefName = (line) => {
    const match = line.match(/#\/components\/parameters\/([A-Za-z0-9_-]+)/);
    return match ? lowerFirst(match[1]) : null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const pathMatch = lines[index].match(pathLine);
    if (!pathMatch) continue;
    const rawPath = pathMatch[1];
    const expected = pathParameterNames(rawPath);
    if (!expected.length) continue;

    let pathEnd = lines.length;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (pathLine.test(lines[cursor]) || lines[cursor] === 'components:') {
        pathEnd = cursor;
        break;
      }
    }

    const pathItemBlock = lines.slice(index + 1, pathEnd);
    const pathParametersStart = pathItemBlock.findIndex((line) => line === '    parameters:');
    const pathParameterNamesSet = new Set();
    if (pathParametersStart >= 0) {
      for (let cursor = pathParametersStart + 1; cursor < pathItemBlock.length; cursor += 1) {
        if (/^    [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(pathItemBlock[cursor])) break;
        const nameMatch = pathItemBlock[cursor].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
        if (nameMatch) pathParameterNamesSet.add(nameMatch[1]);
        const referenceName = parameterRefName(pathItemBlock[cursor]);
        if (referenceName) pathParameterNamesSet.add(referenceName);
      }
    }

    for (let cursor = index + 1; cursor < pathEnd; cursor += 1) {
      if (!methodLine.test(lines[cursor])) continue;
      let operationEnd = cursor + 1;
      while (operationEnd < pathEnd && !methodLine.test(lines[operationEnd])) operationEnd += 1;
      const operation = lines.slice(cursor, operationEnd);
      if (!operation.some((line) => /^\s*x-luckread-contract-status:\s*DISCOVERY_DRAFT\s*$/.test(line))) {
        cursor = operationEnd - 1;
        continue;
      }

      const parametersStart = operation.findIndex((line) => line === '      parameters:');
      let parametersEnd = operation.length;
      const existing = new Set(pathParameterNamesSet);
      if (parametersStart >= 0) {
        parametersEnd = operation.findIndex((line, offset) => offset > parametersStart && /^      [A-Za-z][A-Za-z0-9_-]*:\s*$/.test(line));
        if (parametersEnd < 0) parametersEnd = operation.length;
        for (let offset = parametersStart + 1; offset < parametersEnd; offset += 1) {
          const nameMatch = operation[offset].match(/^\s+- name:\s*([A-Za-z0-9_-]+)/);
          if (nameMatch) existing.add(nameMatch[1]);
          const referenceName = parameterRefName(operation[offset]);
          if (referenceName) existing.add(referenceName);
        }
      }

      const missing = expected.filter((name) => !existing.has(name));
      if (missing.length) {
        const parameterLines = [];
        if (parametersStart < 0) parameterLines.push('      parameters:');
        for (const name of missing) {
          parameterLines.push('        - name: ' + name);
          parameterLines.push('          in: path');
          parameterLines.push('          required: true');
          parameterLines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
        }
        const responseIndex = operation.findIndex((line) => line === '      responses:');
        const insertAt = parametersStart >= 0
          ? cursor + parametersEnd
          : cursor + (responseIndex >= 0 ? responseIndex : operation.length);
        insertions.push({ at: insertAt, lines: parameterLines });
      }
      cursor = operationEnd - 1;
    }
    index = pathEnd - 1;
  }

  for (const insertion of insertions.sort((left, right) => right.at - left.at)) {
    lines.splice(insertion.at, 0, ...insertion.lines);
  }
  return lines.join('\n');
}

function buildOpenApiOperation({ operationId, method, canonicalPath, domain }) {
  const commerceBlock = buildCommerceOpenApiOperation({ operationId, method });
  if (commerceBlock) return commerceBlock;
  const tagMap = {
    auth_identity: 'Auth',
    users_accounts: 'Users',
    content: 'Contents',
    media: 'Media',
    feed: 'Feed',
    interaction: 'Interactions',
    notification: 'Notifications',
    search_discovery: 'Search',
    creator_ip_mcn: 'Creators',
    subscription_entitlement_payment: 'Users',
    audit_compliance: 'Admin',
    analytics: 'Analytics',
    recommendation_realtime: 'Feed',
    open_platform: 'Developer',
  };
  const params = pathParameterNames(canonicalPath);
  const lines = [];
  lines.push(`    ${method.toLowerCase()}:`);
  lines.push(`      tags: [${tagMap[domain] ?? 'Contents'}]`);
  lines.push(`      summary: Discovery draft for ${method} ${canonicalPath}`);
  lines.push(`      operationId: ${operationId}`);
  lines.push('      x-luckread-contract-status: DISCOVERY_DRAFT');
  lines.push(`      x-luckread-source: ${inventoryPath}`);
  if (params.length) {
    lines.push('      parameters:');
    for (const name of params) {
      lines.push(`        - name: ${name}`);
      lines.push('          in: path');
      lines.push('          required: true');
      lines.push("          schema: { $ref: '#/components/schemas/ResourceId' }");
    }
  }
  lines.push('      responses:');
  lines.push('        default:');
  lines.push('          description: Discovery-only operation; detailed response contract remains to be closed.');
  return lines.join('\n');
}

const inventory = readJson(inventoryPath);
const domainPolicies = loadDomainPolicies();
const openapiRaw = fs.readFileSync(`${root}/${openapiPath}`, 'utf8');
const openapiOperations = parseOpenApi(openapiRaw);

const inventoryRecords = [];
for (const [domain, group] of Object.entries(inventory.domains ?? {})) {
  for (const raw of group.endpoint_groups ?? []) {
    const match = String(raw).match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/v1\/\S+)$/);
    if (!match) continue;
    inventoryRecords.push({ method: match[1], path: match[2], domain });
  }
}

const inventoryMap = new Map(inventoryRecords.map((x) => [operationKey(x.method, x.path), x]));
const openapiMap = new Map(openapiOperations.map((x) => [operationKey(x.method, x.path), x]));

let addedToInventory = 0;
for (const op of openapiOperations.sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)))) {
  const key = operationKey(op.method, op.path);
  if (inventoryMap.has(key)) continue;
  const domain = inferDomain(op.path, op.tags);
  if (!inventory.domains[domain]) inventory.domains[domain] = { required: true, endpoint_groups: [] };
  inventory.domains[domain].endpoint_groups.push(`${op.method} ${op.path}`);
  inventoryMap.set(key, { method: op.method, path: op.path, domain });
  addedToInventory += 1;
}
for (const group of Object.values(inventory.domains ?? {})) group.endpoint_groups = [...new Set(group.endpoint_groups)].sort();

const missingOpenApi = [];
for (const [key, record] of inventoryMap) {
  if (openapiMap.has(key)) continue;
  const separator = key.indexOf(' ');
  const method = key.slice(0, separator);
  const path = key.slice(separator + 1);
  const exactPolicy = domainPolicies.find((p) => operationKey(p.method, p.path) === key);
  const operationId = exactPolicy?.operationId ?? generatedOperationId(method, path);
  missingOpenApi.push({ operationId, method, path, domain: record.domain });
}

const { raw: openapiWithOperations, added: addedToOpenApi } = addOpenApiOperations(openapiRaw, missingOpenApi);
const openapiNext = ensureDiscoveryDraftPathParameters(openapiWithOperations);
if (openapiNext !== openapiRaw) fs.writeFileSync(`${root}/${openapiPath}`, openapiNext);



const effectiveOpenApi = parseOpenApi(openapiNext);
const effectiveByKey = new Map(effectiveOpenApi.map((x) => [operationKey(x.method, x.path), x]));

const requiredCommerceOperationIds = new Set([
  'postPaymentsRefunds',
  'getPaymentsHistory',
  'getPaymentsRefunds',
  'getBillingDocuments',
]);
for (const policy of domainPolicies.filter((item) => requiredCommerceOperationIds.has(item.operationId))) {
  const effective = effectiveByKey.get(operationKey(policy.method, policy.path));
  if (!effective || effective.operationId !== policy.operationId) {
    throw new Error(`commerce OpenAPI operation was not synchronized: ${policy.method} ${policy.path} (${policy.operationId})`);
  }
}

const existingPolicy = fs.existsSync(`${root}/${consolidatedPolicyPath}`) ? readJson(consolidatedPolicyPath) : { version: '1.0.0', operations: [] };
const existingPolicyById = new Map((existingPolicy.operations ?? []).map((x) => [x.operationId, x]));
const policyByMethodPath = new Map(domainPolicies.map((p) => [operationKey(p.method, p.path), p]));
const targetOperations = [...effectiveByKey.values()].sort((a, b) => operationKey(a.method, a.path).localeCompare(operationKey(b.method, b.path)));
const usedIds = new Set();
const consolidatedOperations = [];

for (const op of targetOperations) {
  const key = operationKey(op.method, op.path);
  const source = policyByMethodPath.get(key);
  const existing = existingPolicyById.get(op.operationId) ?? (source?.operationId ? existingPolicyById.get(source.operationId) : null);
  let operationId = op.operationId;
  while (usedIds.has(operationId)) operationId = `${operationId}Op`;
  usedIds.add(operationId);

  if (existing) {
    const merged = { ...existing, operationId };
    if (source?.__source === `${apiDir}/commerce-operation-policy.v1.json`) {
      const method = String(op.method).toUpperCase();
      const authorization = source.authorization;
      merged.auth = {
        mode: authorization?.required === false ? 'public' : 'permission',
      };
      merged.permissions = authorization?.permission ? [authorization.permission] : [];
      merged.auditRequired = method !== 'GET' && method !== 'HEAD';
      merged.idempotencyRequired = source.idempotency?.required === true;
      merged.optimisticLockRequired = source.retry?.requiresOptimisticConcurrency === true;
      merged['x-luckread-contract-status'] = source.status ?? merged['x-luckread-contract-status'] ?? 'DISCOVERY_DRAFT';
      merged['x-luckread-source'] = source.__source ?? merged['x-luckread-source'] ?? inventoryPath;
    }
    consolidatedOperations.push(merged);
    continue;
  }

  const authorization = source?.authorization;
  const retry = source?.retry;
  const idempotency = source?.idempotency;
  const stateful = source?.stateMachine?.required === true || operationId === 'transitionAccountState' || operationId === 'transitionContentState';
  let stateMachine = 'none';
  if (operationId === 'transitionAccountState' || /account-state/i.test(op.path)) stateMachine = 'account';
  else if (stateful) stateMachine = 'content';

  const method = String(op.method).toUpperCase();
  const authMode = authorization?.required === false ? 'public' : stateMachine !== 'none' ? 'state-machine' : 'permission';
  const permissions = authorization?.permission ? [authorization.permission] : [];
  consolidatedOperations.push({
    operationId,
    auth: { mode: authMode },
    permissions,
    auditRequired: method !== 'GET' && method !== 'HEAD',
    optimisticLockRequired: retry?.requiresOptimisticConcurrency === true,
    idempotencyRequired: idempotency?.required === true,
    stateMachine,
    'x-luckread-contract-status': source?.status ?? 'DISCOVERY_DRAFT',
    'x-luckread-source': source?.__source ?? inventoryPath,
  });
}

for (const operationId of requiredCommerceOperationIds) {
  if (!consolidatedOperations.some((item) =>
    item.operationId === operationId &&
    item['x-luckread-contract-status'] === 'CONTRACTED_PARTIAL'
  )) {
    throw new Error(`commerce consolidated operation policy was not synchronized: ${operationId}`);
  }
}

writeJson(inventoryPath, inventory);
writeJson(consolidatedPolicyPath, { ...existingPolicy, version: existingPolicy.version ?? '1.0.0', operations: consolidatedOperations });

console.log(JSON.stringify({
  status: 'SYNCHRONIZED_DRAFT',
  openapiOperations: effectiveOpenApi.length,
  inventoryOperations: inventoryMap.size,
  addedToInventory,
  addedToOpenApi,
  consolidatedPolicyOperations: consolidatedOperations.length,
  remainingInventoryWithoutOpenApi: inventoryMap.size - effectiveOpenApi.length,
}, null, 2));
