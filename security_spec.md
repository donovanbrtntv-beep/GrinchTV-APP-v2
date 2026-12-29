# Security Specification — GrinchTV Sessions

## Data Invariants
1. Every document under `/users/{userId}`, `/users/{userId}/watchlist/{itemId}`, and `/users/{userId}/history/{itemId}` belongs exclusively to `request.auth.uid == userId`.
2. Unauthenticated callers can never read or write any document.
3. No user can list `/users` (no account enumeration).
4. `ownerId` and `createdAt` are immutable after creation.
5. All `updatedAt` and `createdAt` timestamps must match `request.time`.
6. Shadow/ghost fields are strictly rejected on both create and update.
7. All document IDs match `^[a-zA-Z0-9_\-]+$` with length `<= 128`.
8. `tvFavorites` is strictly bounded to `<= 200` items with string element guarding on index 0.
9. `progressMinutes` is an integer strictly within `[0, 600]`.
10. `season` and `episode` are integers strictly within `[0, 5000]`.
11. `watchlist` and `history` subcollection writes require the parent `/users/{userId}` document to exist (Master Gate).
12. `allow list` on `watchlist` and `history` explicitly enforces `resource.data.ownerId == request.auth.uid` and `isOwner(userId)`.

## The Dirty Dozen Payloads (Must All Return PERMISSION_DENIED)
1. Unauthenticated read of `/users/userA`.
2. User B reading `/users/userA`.
3. User A listing `/users`.
4. User A creating `/users/userA` with `ownerId: "userB"`.
5. User A creating `/users/userA` with shadow field `isAdmin: true`.
6. User A creating `/users/userA` with forged `createdAt` (not `request.time`).
7. User A updating `/users/userA` changing immutable `ownerId` or `createdAt`.
8. User A creating `/users/userA` with oversized `username` (> 32 chars) or invalid chars.
9. User A creating `/users/userA` with `tvFavorites` array length 201 or non-string first element.
10. User A creating `/users/userA/history/movie_1` when parent `/users/userA` does not exist.
11. User A creating `/users/userA/history/movie_1` with `progressMinutes: 9999` or negative value.
12. User A creating `/users/userA/watchlist/bad$id` with invalid characters or shadow field `extra: 1`.
