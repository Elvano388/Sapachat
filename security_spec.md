# Security Specification — SapaChat Firestore Rules

## 1. Data Invariants
1. **PII Isolation**: User email addresses live strictly under `/users/{uid}/private/info`, readable and writable only by `uid`. Public discovery profiles under `/publicUsers/{uid}` never contain `email`, `phone`, or `address`.
2. **Membership Gate**: Every `/chats/{chatId}` document, its `/memberPrefs/{memberUid}`, and its `/messages/{messageId}` subcollection are readable and writable only by users listed in the parent chat's `participantIds` array (bounded 1–20 UIDs).
3. **Immutable Ownership & Timestamps**: `uid`, `createdBy`, `senderId`, `callerId`, `authorId`, `chatId`, and `createdAt` cannot be modified after creation. All `createdAt` and `updatedAt` fields must equal `request.time`.
4. **Verified Identity**: All write operations require `request.auth != null && request.auth.token.email_verified == true`.
5. **Terminal Call States**: Once a call log reaches `ended`, `missed`, or `rejected`, no further updates are permitted.
6. **Strict Schema Enforcement**: Every write checks exact allowed keys (`hasOnly`) and type/size boundaries, preventing shadow fields and denial-of-wallet oversized strings.

## 2. The "Dirty Dozen" Attack Payloads
1. **Spoofed Sender Message**: Writing to `/chats/dm_a_b/messages/m1` with `senderId: "user_b"` while authenticated as `user_a` -> `PERMISSION_DENIED`.
2. **Ghost Field Injection (Shadow Update)**: Creating `/publicUsers/user_a` with extra key `"isAdmin": true` -> `PERMISSION_DENIED`.
3. **Cross-User PII Read**: `get` on `/users/user_b/private/info` while signed in as `user_a` -> `PERMISSION_DENIED`.
4. **Unverified Email Write**: Creating a status or message with `email_verified: false` -> `PERMISSION_DENIED`.
5. **Oversized Document ID Poisoning**: Creating `/chats/<200-char-invalid-id>` -> `PERMISSION_DENIED`.
6. **Oversized Message Body**: Creating a message with `text.size() == 5000` -> `PERMISSION_DENIED`.
7. **Chat Snooping (Non-Member Read)**: Reading `/chats/dm_b_c/messages/m1` while signed in as `user_a` -> `PERMISSION_DENIED`.
8. **Foreign Pref Tampering**: Updating `/chats/dm_a_b/memberPrefs/user_b` while signed in as `user_a` -> `PERMISSION_DENIED`.
9. **Client-Forged Timestamp**: Creating a message with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
10. **Editing Another User's Message Text**: Updating `text` on a message authored by `user_b` while signed in as `user_a` -> `PERMISSION_DENIED`.
11. **Re-opening Terminal Call Log**: Updating a call log from `status: "ended"` back to `status: "ringing"` -> `PERMISSION_DENIED`.
12. **Blanket Query Scraping**: Querying `/chats` without constraining `where('participantIds', 'array-contains', auth.uid)` -> `PERMISSION_DENIED`.
