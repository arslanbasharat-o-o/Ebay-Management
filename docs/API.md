# API Reference: eBay RMA & Warehouse System

Authentication, authorization headers, error structures, and the core REST endpoints.

For external agent access, see [Reporting API](REPORTING-API.md) for scoped keys, endpoints, and OpenAPI setup.

---

## 1. Authentication & Security

Most API routes require an active authenticated session. Reporting endpoints accept scoped reporting bearer keys, and the OpenAPI specification is public.

### 1.1 Session Delivery
Sessions can be authenticated via:
- **Cookie**: Better Auth HTTP-only secure cookie (`better-auth.session_token`).
- **Header**: Routes that accept an explicit token also support `x-session-token: <session_token>`.

### 1.2 Test / Synthetic Headers (Test Environment Only)
Routes with test authentication support can accept synthetic session headers in `NODE_ENV=test`:
- `x-user-id: <user_uuid>`
- `x-user-role: <ROLE_STRING>`
- `x-assigned-accounts: <comma_separated_account_uuids>`

---

## 2. Standard Error Response

Errors are returned with appropriate HTTP status codes and structured JSON bodies:

```json
{
  "statusCode": 403,
  "code": "FORBIDDEN",
  "error": "You don't have permission to do that. Ask an administrator if you need access."
}
```

### Common HTTP Status Codes
| Status | Code | Meaning |
| :--- | :--- | :--- |
| `200 OK` | `OK` | Request succeeded |
| `201 Created` | `CREATED` | Resource created |
| `400 Bad Request` | `VALIDATION_ERROR` | Missing or invalid input fields |
| `401 Unauthorized` | `UNAUTHORIZED` | Session is missing, expired, or revoked |
| `403 Forbidden` | `FORBIDDEN` | The user's effective permissions or account/location assignments do not allow this action |
| `404 Not Found` | `NOT_FOUND` | Resource identifier does not exist |
| `409 Conflict` | `SOD_VIOLATION` / `IDEMPOTENCY_CONFLICT` | Separation of duties breach or key collision |
| `422 Unprocessable` | `CONSERVATION_OF_QUANTITY_VIOLATION` | Business logic invariant violated |
| `500 Server Error` | `INTERNAL_SERVER_ERROR` | Unhandled runtime exception |

---

## 3. Endpoints Reference

### 3.1 Health & Diagnostic

#### `GET /api/health`
Returns system health, database readiness, and Redis connection state.
- **Access**: Public
- **Response `200 OK`**:
  ```json
  {
    "status": "ok",
    "timestamp": "2026-11-14T21:40:00.000Z",
    "uptime": 42.5,
    "services": {
      "database": "healthy",
      "redis": "healthy"
    }
  }
  ```

---

### 3.2 RMA Intake & Management

#### `GET /api/rma`
Lists returns with pagination, account scoping, and status filters.
- **Permission**: `RMA_VIEW`
- **Query Parameters**:
  - `page`: Integer (default: `1`)
  - `limit`: Integer (default: `20`, max: `100`)
  - `status`: Filter by `RmaStatus`
  - `accountId`: Filter by eBay account UUID
  - `q`: Search query string (matches RMA number, order ID, buyer username)
- **Response `200 OK`**:
  ```json
  {
    "items": [
      {
        "id": "c0000001-0000-0000-0000-000000000001",
        "rmaNumber": "RMA-2026-000001",
        "ebayAccountId": "a0000001-0000-0000-0000-000000000001",
        "orderId": "14-08291-19284",
        "returnRequestId": "RET-2026-001",
        "buyerUsername": "buyer_electronics_99",
        "status": "RECEIVED",
        "priority": "NORMAL",
        "createdAt": "2026-11-14T10:00:00.000Z"
      }
    ],
    "pagination": { "page": 1, "limit": 25, "total": 1, "totalPages": 1 }
  }
  ```

#### `POST /api/rma`
Creates a new RMA return record and generates a monotonic `RMA-YYYY-NNNNNN` identifier.
- **Permission**: `RMA_CREATE`
- **Request Body**:
  ```json
  {
    "ebayAccountId": "a0000001-0000-0000-0000-000000000001",
    "orderId": "14-08291-19284",
    "returnRequestId": "RET-2026-001",
    "buyerUsername": "buyer_electronics_99",
    "reasonCategory": "DEFECTIVE_ITEM",
    "lineItems": [
      {
        "sku": "IPHONE-13-128-BLK",
        "itemId": "165892182910",
        "title": "Apple iPhone 13 - 128GB - Midnight (Unlocked)",
        "expectedQuantity": 1
      }
    ]
  }
  ```
- **Response `201 Created`**: Returns the complete created RMA object with nested `lineItems`.

#### `POST /api/rma/[id]/status`
Advances an RMA through its 12-state lifecycle. Physical receipt, receiving closure, inspection completion, and disposition execution must use their dedicated workflow endpoints.
- **Permission**: `RMA_TRANSITION`
- **Request Body**:
  ```json
  {
    "toStatus": "ACCEPTED",
    "reason": "Customer uploaded tracking information.",
    "notes": "USPS tracking 9400100000000000000000"
  }
  ```

---

### 3.3 Physical Dock Receiving

#### `POST /api/receiving`
Records physical dock intake, validates carrier tracking, and logs discrepancies.
- **Permission**: `RECEIVING_CONFIRM`
- **Request Body**:
  ```json
  {
    "rmaId": "c0000001-0000-0000-0000-000000000001",
    "receivingLocationId": "loc-dock-01",
    "packageCount": 1,
    "packageCondition": "INTACT",
    "items": [
      {
        "rmaLineItemId": "line-01-uuid",
        "quantityReceived": 1,
        "serializedUnits": [
          { "serialNumber": "F2LW89X0Q16M" }
        ]
      }
    ]
  }
  ```

#### `POST /api/receiving/close`
Closes the receiving stage for an RMA, transitioning it to `INSPECTION_IN_PROGRESS`.
- **Permission**: `RECEIVING_CONFIRM`
- **Request Body**:
  ```json
  {
    "rmaId": "c0000001-0000-0000-0000-000000000001",
    "reason": "All expected packages received and verified."
  }
  ```

---

### 3.4 Product Inspection & Grading

#### `POST /api/inspection`
Records technical inspection checklist, functional test results, cosmetic grade, and defect photo attachments.
- **Permission**: `INSPECTION_EXECUTE`
- **Request Body**:
  ```json
  {
    "rmaId": "c0000001-0000-0000-0000-000000000001",
    "rmaLineItemId": "line-01-uuid",
    "skuVerified": true,
    "itemIdVerified": true,
    "serialVerified": true,
    "appearanceGrade": "GRADE_A",
    "functionalStatus": "PASS",
    "functionalTestPassed": true,
    "recommendedDisposition": "RESTOCK",
    "inspectorNotes": "Minor cosmetic wear on bezel. Battery health 94%.",
    "attachments": [
      {
        "fileName": "bezel-scratch.jpg",
        "fileSize": 2048500,
        "mimeType": "image/jpeg",
        "s3Key": "photos/2026/11/bezel-scratch.jpg",
        "s3Bucket": "configured-private-bucket"
      }
    ]
  }
  ```

---

### 3.5 Multi-Channel Split Disposition

#### `POST /api/disposition`
Proposes an allocation of received inventory across channels (`RESTOCK`, `RELIST`, `REPAIR`, `SCRAP`, `HOLD`).
- **Permission**: `DISPOSITION_PROPOSE`
- **Request Body**:
  ```json
  {
    "rmaId": "c0000001-0000-0000-0000-000000000001",
    "items": [
      {
        "rmaLineItemId": "line-01-uuid",
        "channel": "RESTOCK",
        "quantity": 1,
        "targetLocationId": "loc-bin-a1-02",
        "conditionGrade": "GRADE_A"
      }
    ]
  }
  ```

#### `POST /api/disposition/[id]/approve`
Reviews and approves or rejects a disposition proposal. Enforces Separation of Duties (the inspector cannot approve).
- **Permission**: `DISPOSITION_APPROVE` (`CAN_APPROVE_SCRAP` when approving a proposal that includes scrap)
- **Request Body**:
  ```json
  {
    "action": "APPROVE"
  }
  ```
  *(To reject, pass `action: "REJECT"` and `rejectionReason: "Reason string"`)*

---

### 3.6 Outbound Shipping & Fulfillment

#### `POST /api/shipping`
Creates an outbound shipment order (`SHIP-YYYY-NNNNNN`) and reserves inventory.
- **Permission**: `SHIPPING_CREATE_ORDER`

#### `POST /api/shipping/[id]/pick`
Confirms physical bin pick for shipment lines.
- **Permission**: `SHIPPING_PICK`

#### `POST /api/shipping/[id]/pack`
Records carton dimensions, weight, and box type.
- **Permission**: `SHIPPING_PACK`

#### `POST /api/shipping/[id]/dispatch`
Deducts reserved stock, updates serialized units to `SHIPPED`, and records tracking number.
- **Permission**: `SHIPPING_DISPATCH`

---

### 3.7 Operational Reports & Exports

#### `GET /api/reports`
Lists all 19 available operational reports with catalog metadata.
- **Permission**: `REPORT_VIEW_ALL` or `REPORT_VIEW_SCOPED`

#### `GET /api/reports/[reportId]/export?format=csv`
Streams real-time report dataset as CSV (`format=csv`) or Excel (`format=xlsx`).
- **Permission**: `REPORT_EXPORT`
- **Response Headers**:
  - `Content-Type: text/csv; charset=utf-8` or `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
  - `Content-Disposition: attachment; filename="<reportId>-YYYY-MM-DD.<ext>"`

---

### 3.8 Inventory

#### `GET /api/inventory/items/[id]/listings`

Lists eBay listings for the given catalog product UUID in the user's account scope. Requires `INVENTORY_VIEW`.

#### `POST /api/inventory/items/[id]/listings`

Creates or updates the listing for the given product and `ebayAccountId`. Optional fields are `ebayItemId`, `listedPriceCents`, and `isActive`. Omitted fields keep their values on update. Requires `INVENTORY_ADJUST` and account access. Setting or clearing `listedPriceCents` also requires `INVENTORY_PRICE_MANAGE`.

#### `PATCH /api/inventory/items/[id]/listings/[listingId]`

Updates the supplied fields on an existing listing using the same write permissions as the create route.

#### `DELETE /api/inventory/items/[id]/listings/[listingId]`

Removes the listing for the given product. Requires `INVENTORY_ADJUST` and access to its eBay account.

#### `POST /api/inventory/adjustments`

Moves or removes unallocated, non-serialized stock through the inventory ledger. Requires `INVENTORY_ADJUST` and access to the work areas involved. Send `sku`, `mode` (`MOVE` or `REMOVE`), `quantity`, `sourceLocationId`, `reason`, and a UUID `idempotencyKey`. A move also requires `destinationLocationId`. Retry the same operation with the original key.
