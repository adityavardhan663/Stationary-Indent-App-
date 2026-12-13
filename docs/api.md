# Stationery Indent App - API Contract

This document is the official API specification agreed upon for the Stationery Indent App. All endpoints are prefixed with `/api`.

Authentication is handled via Bearer JWT in the `Authorization` header:
`Authorization: Bearer <token>`

---

## 1. Authentication & Profile

### POST /api/auth/login
* **Access**: Public
* **Purpose**: Authenticates a user with Staff ID and password.
* **Request Body**:
```json
{
  "staffId": "FAC101",
  "password": "Password@123"
}
```
* **Success Response (200 OK)**:
```json
{
  "data": {
    "token": "eyJhbGciOi...",
    "user": {
      "id": "u004",
      "staffId": "FAC101",
      "name": "Prof. Aditya Verma",
      "department": "CSE",
      "departments": ["CSE", "AIDS"],
      "role": "faculty",
      "available": true,
      "mustChangePassword": false
    }
  }
}
```
* **Error Response (401 Unauthorized)**:
```json
{
  "message": "Invalid staff ID or password"
}
```

### POST /api/auth/logout
* **Access**: Authenticated (Any role) (also mounted at `/api/logout`)
* **Purpose**: Increments the user's `tokenVersion` so existing Bearer JWTs issued for that account are invalidated immediately.
* **Success Response (200 OK)**:
```json
{
  "data": {
    "message": "Logged out successfully"
  }
}
```

### POST /api/auth/change-password
* **Access**: Authenticated (Any role) (also mounted at `/api/change-password`)
* **Password Policy**:
  * `newPassword` must be `12` to `128` characters long and non-blank.
  * Must include at least one uppercase letter, lowercase letter, digit, and special character.
  * Cannot match the user's current password.
  * Users with `mustChangePassword: true` cannot set `Password@123`.
* **Request Body** (`oldPassword` or `currentPassword`):
```json
{
  "oldPassword": "TempReconcile#2026",
  "newPassword": "Individual@User2026!"
}
```
* **Success Response (200 OK)** *(clears `mustChangePassword`, increments `tokenVersion` to invalidate prior JWTs, and returns a fresh rotated `token`)*:
```json
{
  "data": {
    "message": "Password changed successfully",
    "token": "eyJhbGciOi...",
    "user": {
      "id": "u007",
      "staffId": "HOD02",
      "name": "Dr. Vikram Menon",
      "department": "ECE",
      "departments": ["ECE"],
      "role": "hod",
      "available": true,
      "mustChangePassword": false
    }
  }
}
```

### First-Login Password Enforcement (`ENFORCE_MUST_CHANGE_PASSWORD`)
* Controlled by `ENFORCE_MUST_CHANGE_PASSWORD` (default `false` — disabled).
* When `false`, users with `mustChangePassword: true` receive the flag on `POST /api/auth/login` and `GET /api/me`, and retain full access until clients adopt the flow.
* When `true`, authenticated users with `mustChangePassword: true` are restricted to `GET /api/me` (`/api/auth/me`), `POST /api/change-password` (`/api/auth/change-password`), and `POST /api/logout` (`/api/auth/logout`). All other protected business endpoints respond with **403 Forbidden**:
```json
{
  "message": "Password change required before accessing this resource.",
  "code": "MUST_CHANGE_PASSWORD"
}
```

### GET /api/me
* **Access**: Authenticated (Any role) (also mounted at `/api/auth/me`)
* **Success Response (200 OK)**:
```json
{
  "data": {
    "_id": "u004",
    "staffId": "FAC101",
    "name": "Prof. Aditya Verma",
    "department": "CSE",
    "departments": ["CSE", "AIDS"],
    "role": "faculty",
    "available": true,
    "mustChangePassword": false,
    "email": "aditya.v@college.edu",
    "phone": "+91 9876543210",
    "devices": [
      {
        "deviceId": "dev-phone-aditya",
        "label": "OnePlus 11",
        "approved": true,
        "registeredAt": "2026-12-12T10:00:00.000Z"
      }
    ]
  }
}
```

### GET /api/units
* **Access**: Authenticated (Any role)
* **Success Response (200 OK)**:
```json
{
  "data": {
    "units": [
      { "name": "CSE", "type": "academic", "hasHod": true },
      { "name": "AIDS", "type": "academic", "hasHod": true },
      { "name": "AIML", "type": "academic", "hasHod": true },
      { "name": "BioTech", "type": "academic", "hasHod": true },
      { "name": "MECH", "type": "academic", "hasHod": true },
      { "name": "CCE", "type": "academic", "hasHod": true },
      { "name": "ECE", "type": "academic", "hasHod": true },
      { "name": "VLSI", "type": "academic", "hasHod": true },
      { "name": "CSBS", "type": "academic", "hasHod": true },
      { "name": "Library", "type": "non-academic", "hasHod": false },
      { "name": "Accounting", "type": "non-academic", "hasHod": false },
      { "name": "Admin Office", "type": "non-academic", "hasHod": false }
    ],
    "academic": ["CSE", "AIDS", "AIML", "BioTech", "MECH", "CCE", "ECE", "VLSI", "CSBS"],
    "nonAcademic": ["Library", "Accounting", "Admin Office"]
  }
}
```

### PATCH /api/users/me/availability
* **Access**: `hod`
* **Request Body**: `{ "available": false }`
* **Success Response (200 OK)**:
```json
{
  "data": {
    "available": false,
    "availabilityUpdatedAt": "2026-12-12T10:21:50.875Z"
  }
}
```

### PATCH /api/users/:id/availability
* **Access**: `admin` (target user must have role `hod`)
* **Request Body**: `{ "available": false }`
* **Success Response (200 OK)**:
```json
{
  "data": {
    "userId": "u007",
    "available": false,
    "availabilityUpdatedAt": "2026-12-12T10:21:50.881Z"
  }
}
```

### POST /api/me/devices
* **Access**: Authenticated (Any role)
* **Request Body**:
```json
{
  "deviceId": "dev-phone-9912",
  "label": "Pixel 7"
}
```
* **Success Response (200 OK)**:
```json
{
  "data": {
    "message": "Device registered and pending administrator approval",
    "deviceId": "dev-phone-9912",
    "approved": false
  }
}
```

### POST /api/users
* **Access**: `admin`
* **Purpose**: Creates a user account with role/department placement validation, `mustChangePassword: true`, and a cryptographically random 16-character temporary password (if `tempPassword` is omitted; explicit `tempPassword` must satisfy the 12-character password policy and cannot be `Password@123`).
* **Success Response (201 Created)** *(returns `temporaryPassword` once; never stored in plaintext or returned in `GET /api/users` / `GET /api/me`)*:
```json
{
  "data": {
    "_id": "u1797...",
    "staffId": "AO02",
    "name": "Second AO",
    "role": "ao",
    "department": "",
    "departments": [],
    "mustChangePassword": true,
    "temporaryPassword": "<one-time-generated-temp-password>"
  }
}
```

### POST /api/users/:id/reset-password
* **Access**: `admin`
* **Purpose**: Generates a new CSPRNG temporary password (or validates an explicit `tempPassword`), sets `mustChangePassword: true`, increments `tokenVersion` (invalidating existing JWTs), preserves registered devices, and logs `PASSWORD_RESET_ADMIN`.
* **Request Body**: `{}` (or `{ "tempPassword": "<12+ char password>" }`)
* **Success Response (200 OK)**:
```json
{
  "data": {
    "message": "Temporary password generated and set successfully. Share it securely; it is shown only once.",
    "temporaryPassword": "<one-time-generated-temp-password>",
    "mustChangePassword": true
  }
}
```

---

## 2. Items & Inventory

### GET /api/items
* **Access**: Authenticated (Any role)
* **Query Params**:
  * `search` (optional string): Case-insensitive match on name or code
  * `category` (optional string)
  * `active` (optional boolean, default true)
* **Success Response (200 OK)**:
```json
{
  "data": [
    {
      "_id": "6735a1...",
      "name": "A4 Copier Paper 75GSM",
      "code": "PAP-A4-75",
      "category": "Paper",
      "unit": "ream",
      "stock": 42,
      "reorderLevel": 10,
      "maxPerIndent": 5,
      "active": true
    }
  ]
}
```

### POST /api/items
* **Access**: `storekeeper`, `admin`
* **Request Body**:
```json
{
  "name": "Whiteboard Marker Blue",
  "code": "MRK-WB-BLU",
  "category": "Writing",
  "unit": "piece",
  "stock": 50,
  "reorderLevel": 15,
  "maxPerIndent": 10
}
```
* **Success Response (201 Created)**: Returns the newly created item document.

### PATCH /api/items/:id
* **Access**: `storekeeper`, `admin`
* **Request Body**: Fields to update (e.g., `reorderLevel`, `maxPerIndent`, `active`).

---

## 3. Stock Management

### POST /api/stock/in
* **Access**: `storekeeper`, `admin`
* **Request Body**:
```json
{
  "itemId": "6735a1...",
  "quantity": 50,
  "reference": "PO-2026-881 / Bill 9021",
  "supplier": "Stationery Mart",
  "notes": "Annual replenishment batch"
}
```
* **Success Response (200 OK)**:
```json
{
  "data": {
    "message": "Stock added successfully",
    "newStock": 92
  }
}
```

### POST /api/stock/adjust
* **Access**: `admin`, `storekeeper`
* **Request Body**:
```json
{
  "itemId": "6735a1...",
  "actualStock": 40,
  "reason": "Physical store count audit"
}
```

### GET /api/stock/ledger?item=:itemId
* **Access**: `storekeeper`, `admin`
* **Success Response (200 OK)**: Returns chronological transaction history for the item.

---

## 4. Indents (Requests & Issue Lifecycle)

### POST /api/indents
* **Access**: `faculty`, `staff`, `hod`, `ao`, `admin`
* **Request Body**:
```json
{
  "department": "CSE",
  "items": [
    { "itemId": "i001", "quantity": 1 }
  ],
  "confirmation": {
    "method": "biometric",
    "deviceId": "dev-phone-aditya"
  },
  "urgency": "Urgent",
  "neededBy": "2026-12-01",
  "neededWithin": "2 days",
  "purpose": "Exam printing",
  "notes": "Priority",
  "remarks": "Required for semester exam printing"
}
```
* **Department Rules**:
  * Must be an exact case-sensitive unit from `GET /api/units` (`400` on invalid unit).
  * `faculty` / `staff`: restricted to their `departments` (`403` otherwise); `department` may be omitted if the user belongs to exactly one unit (`400 department is required.` if multiple).
  * `hod`: restricted to their own academic department.
  * `ao` / `admin`: any valid unit (`department` required).

#### Optional Fields & Legacy Remarks Precedence:
* **`urgency`**: Optional string (`"Urgent"`, `"Normal"`, or `"Not urgent"`, case-insensitive). Any other value is rejected with `400 Bad Request`. If omitted (and not found in legacy remarks), no urgency is stored; the admin Issue Queue displays and sorts a missing urgency as `"Normal"`.
* **`neededBy`**: Optional target date string. Supports ISO date (`YYYY-MM-DD`), ISO datetime (`YYYY-MM-DDTHH:mm:ss.sssZ`), or human-readable format (`DD MMM YYYY`, e.g., `"28 Nov 2026"`). Impossible calendar dates (such as `2026-02-30`) are rejected with `400 Bad Request`.
* **`neededWithin`**: Optional string expressing timeframe (e.g., `"3 days"`).
* **`purpose`**: Optional string describing requisition purpose.
* **`notes`**: Optional string for additional comments.
* **Legacy Remarks Fallback**: When structured fields (`urgency`, `neededBy`, `neededWithin`, `purpose`, `notes`) are absent, undefined, or empty, the backend automatically parses legacy formatted `remarks` strings matching patterns like:
  `"Urgency: Urgent | Needed by: 29 Nov 2026 (3 days) | Purpose: Exam | Notes: Urgent printing"`
  Structured request fields take strict precedence over parsed remarks. Remarks are used as fallback only when the real field is absent or blank. The original `remarks` string is always preserved intact.
* **Success Response (201 Created)** (`requester` stays an ID, plus null approval fields):
```json
{
  "data": {
    "_id": "ind17970709108139ax",
    "indentNo": "IND-2026-000102",
    "status": "REQUESTED",
    "department": "CSE",
    "requester": "u004",
    "items": [
      {
        "item": "i001",
        "nameSnapshot": "A4 Copier Paper 75GSM",
        "unit": "ream",
        "qtyRequested": 1,
        "qtyIssued": 0
      }
    ],
    "confirmation": {
      "method": "biometric",
      "at": "2026-12-12T10:21:50.812Z",
      "deviceId": "dev-phone-aditya"
    },
    "remarks": "",
    "hodApprovedBy": null,
    "hodApprovedAt": null,
    "aoApprovedBy": null,
    "aoApprovedAt": null,
    "rejectedBy": null,
    "rejectedAt": null,
    "rejectedStage": null,
    "rejectionReason": null,
    "issuedBy": null,
    "issuedAt": null,
    "createdAt": "2026-12-12T10:21:50.813Z",
    "updatedAt": "2026-12-12T10:21:50.813Z",
    "urgency": "Urgent",
    "neededWithin": "2 days",
    "neededBy": "2026-12-01T00:00:00.000Z",
    "purpose": "Exam printing",
    "notes": "Priority"
  }
}
```

### GET /api/indents/mine
* **Access**: Authenticated (Any role)
* **Success Response (200 OK)**:
```json
{
  "data": [
    {
      "_id": "ind17970709108139ax",
      "indentNo": "IND-2026-000102",
      "status": "REQUESTED",
      "department": "CSE",
      "requester": {
        "_id": "u004",
        "name": "Prof. Aditya Verma",
        "staffId": "FAC101",
        "department": "CSE",
        "email": "aditya.v@college.edu"
      },
      "items": [
        {
          "item": "i001",
          "nameSnapshot": "A4 Copier Paper 75GSM",
          "unit": "ream",
          "qtyRequested": 1,
          "qtyIssued": 0
        }
      ],
      "confirmation": {
        "method": "biometric",
        "at": "2026-12-12T10:21:50.812Z",
        "deviceId": "dev-phone-aditya"
      },
      "remarks": "",
      "hodApprovedBy": null,
      "hodApprovedAt": null,
      "aoApprovedBy": null,
      "aoApprovedAt": null,
      "rejectedBy": null,
      "rejectedAt": null,
      "rejectedStage": null,
      "rejectionReason": null,
      "issuedBy": null,
      "issuedAt": null,
      "createdAt": "2026-12-12T10:21:50.813Z",
      "updatedAt": "2026-12-12T10:21:50.813Z"
    }
  ],
  "total": 1
}
```

### GET /api/indents
* **Access**: `storekeeper`, `admin`, `hod`, `ao` (`hod` restricted to own department)
* **Query Params**: `status` (valid indent status), `department` (valid unit), `search` (string, regex-escaped). Objects/arrays rejected with `400`.
* **Success Response (200 OK)**: `{ "data": [ <serializedIndent> ], "total": 1 }`.

### GET /api/indents/pending-ao
* **Access**: `ao`, `admin`
* **Purpose**: Lists indents ready for AO review (`AWAITING_AO`, `AWAITING_AO_DIRECT`, `AWAITING_HOD_UNAVAILABLE`), sorted oldest first, with `stage` and `canApprove`.
* **Success Response (200 OK)**:
```json
{
  "data": [
    {
      "_id": "ind17970709108139ax",
      "indentNo": "IND-2026-000102",
      "status": "HOD_APPROVED",
      "department": "CSE",
      "requester": {
        "_id": "u004",
        "name": "Prof. Aditya Verma",
        "staffId": "FAC101",
        "department": "CSE",
        "email": "aditya.v@college.edu"
      },
      "items": [...],
      "hodApprovedBy": {
        "_id": "u003",
        "name": "Dr. Ananya Rao (HOD CSE)",
        "staffId": "HOD01",
        "department": "CSE"
      },
      "hodApprovedAt": "2026-12-12T10:21:50.827Z",
      "stage": "AWAITING_AO",
      "canApprove": true
    }
  ],
  "total": 1
}
```

### PATCH /api/indents/:id/hod-approve
* **Access**: `hod`, `admin` (also aliased at `PATCH /api/indents/:id/approve`)
* **Request Body**: None
* **Success Response (200 OK)**: `{ "data": { "message": "Indent IND-2026-000102 approved by HOD", "indent": { "status": "HOD_APPROVED", ... } } }`

### PATCH /api/indents/:id/hod-reject
* **Access**: `hod`, `admin`
* **Request Body**: `{ "reason": "Insufficient justification" }` (required, 1–500 chars)
* **Success Response (200 OK)**: `{ "data": { "message": "Indent IND-2026-000103 rejected", "indent": { "status": "REJECTED", "rejectedStage": "HOD", "rejectionReason": "Insufficient justification", ... } } }`

### PATCH /api/indents/:id/ao-approve
* **Access**: `ao`, `admin`
* **Request Body**: None
* **Success Response (200 OK)**: `{ "data": { "message": "Indent IND-2026-000102 approved by AO", "indent": { "status": "APPROVED", ... } } }`

### PATCH /api/indents/:id/ao-reject
* **Access**: `ao`, `admin`
* **Request Body**: `{ "reason": "Budget freeze" }` (required, 1–500 chars)
* **Success Response (200 OK)**: `{ "data": { "message": "Indent IND-2026-000104 rejected", "indent": { "status": "REJECTED", "rejectedStage": "AO", "rejectionReason": "Budget freeze", ... } } }`

### PATCH /api/indents/:id/reject
* **Access**: `hod`, `ao`, `admin`
* **Purpose**: Role/status-aware reject alias (`ao` -> AO reject, `hod` -> HOD reject, `admin` -> AO reject if `HOD_APPROVED`, HOD reject otherwise). Accepts `{ "reason": "..." }` or legacy `{ "remarks": "..." }`.

### PATCH /api/indents/:id/issue
* **Access**: `storekeeper`, `admin` (indent must be `APPROVED`; returns `409` otherwise)
* **Purpose**: Atomically claims the indent and deducts inventory (rolls back stock and claim if any item lacks stock), then writes stock ledger transactions.
* **Request Body** (optional adjustments):
```json
{
  "itemsIssued": [
    { "itemId": "i001", "qtyIssued": 1 }
  ],
  "remarks": "Issued at counter"
}
```
* **Success Response (200 OK)**:
```json
{
  "data": {
    "message": "Indent IND-2026-000102 successfully issued",
    "indent": {
      "_id": "ind17970709108139ax",
      "indentNo": "IND-2026-000102",
      "status": "ISSUED",
      "department": "CSE",
      "issuedBy": {
        "_id": "u002",
        "name": "Rajesh Kumar (Storekeeper)",
        "staffId": "SK001",
        "department": ""
      },
      "issuedAt": "2026-12-12T10:21:50.850Z"
    }
  }
}
```

### PATCH /api/indents/:id/cancel
* **Access**: Requester or `admin` (only from `REQUESTED`, `HOD_APPROVED`, or `APPROVED`; else `409`)
* **Request Body**: `{ "remarks": "No longer needed" }` (optional)
* **Success Response (200 OK)**: `{ "data": { "message": "Indent IND-2026-000105 cancelled", "indent": { "status": "CANCELLED", ... } } }`

---

## 5. Reports & Audit

### GET /api/reports/monthly?month=2026-11
* **Access**: `storekeeper`, `admin`
* **Success Response (200 OK)**: Aggregated issue quantities and counts grouped by department and item.

### GET /api/reports/low-stock
* **Access**: `storekeeper`, `admin`
* **Success Response (200 OK)**: List of items where current `stock <= reorderLevel`.

### GET /api/reports/export.csv
* **Access**: `storekeeper`, `admin`
* **Success Response (200 OK)**: Returns CSV stream of indent records.

### GET /api/audit
* **Access**: `admin`
* **Success Response (200 OK)**: Recent system activity logs.

### GET /api/health
* **Access**: Public
* **Success Response (200 OK)**:
```json
{
  "ok": true,
  "time": "2026-11-13T23:00:00.000Z"
}
```

---

## 6. Notifications

### GET /api/notifications?page=1&limit=50
* **Access**: Authenticated (Any role, own notifications only; `limit` max 100)
* **Success Response (200 OK)**:
```json
{
  "data": [
    {
      "_id": "n1797070910850qbhd",
      "title": "Indent issued",
      "message": "Your indent IND-2026-000102 has been issued.",
      "indent": "ind17970709108139ax",
      "read": false,
      "createdAt": "2026-12-12T10:21:50.850Z"
    }
  ],
  "total": 3,
  "page": 1,
  "limit": 50
}
```

### GET /api/notifications/unread-count
* **Access**: Authenticated (Any role)
* **Success Response (200 OK)**:
```json
{
  "data": {
    "count": 3
  }
}
```

### PATCH /api/notifications/:id/read
* **Access**: Authenticated (own notifications only; returns `404` for missing or other users' notifications)
* **Success Response (200 OK)**:
```json
{
  "data": {
    "_id": "n1797070910850qbhd",
    "title": "Indent issued",
    "message": "Your indent IND-2026-000102 has been issued.",
    "indent": "ind17970709108139ax",
    "read": true,
    "createdAt": "2026-12-12T10:21:50.850Z"
  }
}
```

### PATCH /api/notifications/read-all
* **Access**: Authenticated (Any role)
* **Success Response (200 OK)**:
```json
{
  "data": {
    "updated": 2
  }
}
```
