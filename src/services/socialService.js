import { db, FieldValue, requireFirebase } from '../config/firebase.js';
import { httpError } from '../utils/http.js';

const idPair = (a, b) => [a, b].sort().join('__');
const cleanUser = (uid, data = {}) => ({
  uid, firstName: data.firstName || '', lastName: data.lastName || '',
  username: data.username || '', photoURL: data.photoURL || '',
  verified: Boolean(data.verified)
});
const dateValue = (value) => value?.toMillis?.() ?? (typeof value === 'number' ? value : Date.parse(value || '') || 0);
const notify = async (uid, notification) => db.collection('users').doc(uid).collection('notifications').add({
  ...notification, read: false, createdAt: FieldValue.serverTimestamp()
});
const requireUser = async (uid) => {
  const snap = await db.collection('users').doc(uid).get();
  if (!snap.exists) throw httpError(404, 'Utilisateur introuvable.', 'USER_NOT_FOUND');
  return snap.data();
};

async function isBlockedEither(uid, otherUid) {
  const refs = [db.collection('userBlocks').doc(`${uid}__${otherUid}`), db.collection('userBlocks').doc(`${otherUid}__${uid}`)];
  const snaps = await Promise.all(refs.map(ref => ref.get()));
  return snaps.some(snap => snap.exists);
}
async function blockedIds(uid) {
  const [outgoing, incoming] = await Promise.all([
    db.collection('userBlocks').where('blockerUid', '==', uid).limit(500).get(),
    db.collection('userBlocks').where('blockedUid', '==', uid).limit(500).get()
  ]);
  return new Set([...outgoing.docs.map(doc => doc.data().blockedUid), ...incoming.docs.map(doc => doc.data().blockerUid)]);
}
export async function getFeed({ uid, limit = 20, before = null }) {
  requireFirebase();
  const n = Math.max(1, Math.min(Number(limit) || 20, 30));
  const blocked = await blockedIds(uid);
  let query = db.collection('posts').orderBy('createdAt', 'desc').limit(Math.min(n + blocked.size, 60));
  if (before) {
    const cursor = await db.collection('posts').doc(String(before)).get();
    if (cursor.exists) query = query.startAfter(cursor);
  }
  const snap = await query.get();
  const visibleDocs = snap.docs.filter(doc => !blocked.has(doc.data().authorUid)).slice(0, n);

  const authorCache = new Map();
  const resolveAuthor = (authorUid, fallback = {}) => {
    if (!authorCache.has(authorUid)) {
      authorCache.set(authorUid, (async () => {
        const [userSnap, avatarSnap] = await Promise.all([
          db.collection('users').doc(authorUid).get(),
          db.collection('avatars').doc(authorUid).get()
        ]);
        const user = userSnap.exists ? userSnap.data() : fallback;
        const avatar = avatarSnap.exists ? avatarSnap.data() : {};
        const photoURL = avatar.data
          ? `data:${avatar.contentType || 'image/webp'};base64,${avatar.data}`
          : user.photoURL || fallback.photoURL || '';
        return cleanUser(authorUid, { ...fallback, ...user, photoURL });
      })());
    }
    return authorCache.get(authorUid);
  };

  const posts = await Promise.all(visibleDocs.map(async doc => {
    const data = doc.data();
    const authorUid = data.authorUid || data.author?.uid || '';
    const [likeSnap, ownLike, commentSnap, ownFavorite, author] = await Promise.all([
      doc.ref.collection('likes').count().get(),
      doc.ref.collection('likes').doc(uid).get(),
      doc.ref.collection('comments').count().get(),
      db.collection('users').doc(uid).collection('favorites').doc(doc.id).get(),
      resolveAuthor(authorUid, data.author || {})
    ]);
    return {
      id: doc.id, author,
      text: data.text || '', photoData: data.photoData || null,
      photoMimeType: data.photoMimeType || null,
      createdAt: dateValue(data.createdAt), likesCount: likeSnap.data().count,
      commentsCount: commentSnap.data().count, likedByMe: ownLike.exists, favoritedByMe: ownFavorite.exists
    };
  }));
  return { posts, nextCursor: snap.docs.length >= n ? snap.docs.at(-1).id : null };
}

export async function createPost(uid, { text = '', photoData = null, photoMimeType = null }) {
  requireFirebase();
  const trimmed = String(text).trim();
  if (!trimmed && !photoData) throw httpError(400, 'Une publication doit contenir du texte ou une image.', 'EMPTY_POST');
  if (trimmed.length > 5000) throw httpError(400, 'Texte trop long (maximum 5000 caractères).', 'POST_TOO_LONG');
  let image = null;
  if (photoData) {
    const match = String(photoData).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match || !['image/jpeg', 'image/png', 'image/webp'].includes(photoMimeType || match[1])) {
      throw httpError(400, 'Image invalide. Formats acceptés : JPEG, PNG, WebP.', 'INVALID_POST_IMAGE');
    }
    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.length > 450_000) throw httpError(413, 'Image trop volumineuse pour une publication.', 'POST_IMAGE_TOO_LARGE');
    image = { photoData: match[0], photoMimeType: match[1] };
  }
  const user = await requireUser(uid);
  const ref = await db.collection('posts').add({
    authorUid: uid, author: cleanUser(uid, user), text: trimmed,
    ...(image || {}), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    likesCount: 0, commentsCount: 0
  });
  return { id: ref.id, author: cleanUser(uid, user), text: trimmed, ...(image || {}), createdAt: Date.now(), likesCount: 0, commentsCount: 0, likedByMe: false };
}
export async function deletePost(uid, postId) {
  requireFirebase();
  const ref = db.collection('posts').doc(postId);
  const snap = await ref.get();
  if (!snap.exists) throw httpError(404, 'Publication introuvable.', 'POST_NOT_FOUND');
  if (snap.data().authorUid !== uid) throw httpError(403, 'Vous ne pouvez supprimer que vos publications.', 'POST_FORBIDDEN');
  // Remove nested data before deleting parent document.
  for (const sub of ['likes', 'comments']) {
    let children;
    do {
      children = await ref.collection(sub).limit(400).get();
      if (!children.empty) { const batch = db.batch(); children.docs.forEach(d => batch.delete(d.ref)); await batch.commit(); }
    } while (!children.empty);
  }
  await ref.delete();
  return { deleted: true };
}
export async function toggleLike(uid, postId) {
  requireFirebase();
  const postRef = db.collection('posts').doc(postId);
  const likeRef = postRef.collection('likes').doc(uid);
  const initialPost = await postRef.get();
  if (!initialPost.exists) throw httpError(404, 'Publication introuvable.', 'POST_NOT_FOUND');
  if (await isBlockedEither(uid, initialPost.data().authorUid)) throw httpError(403, 'Cette action n’est pas autorisée.', 'USER_BLOCKED');
  let liked;
  await db.runTransaction(async tx => {
    const [post, like] = await Promise.all([tx.get(postRef), tx.get(likeRef)]);
    if (!post.exists) throw httpError(404, 'Publication introuvable.', 'POST_NOT_FOUND');
    liked = !like.exists;
    if (liked) tx.create(likeRef, { uid, createdAt: FieldValue.serverTimestamp() });
    else tx.delete(likeRef);
    tx.update(postRef, { likesCount: FieldValue.increment(liked ? 1 : -1), updatedAt: FieldValue.serverTimestamp() });
  });
  const post = await postRef.get();
  if (liked && post.data().authorUid !== uid) await notify(post.data().authorUid, { type: 'like', actorUid: uid, postId });
  return { liked, likesCount: Math.max(0, post.data().likesCount || 0) };
}
export async function toggleFavorite(uid, postId) {
  requireFirebase();
  if (!postId || typeof postId !== 'string') {
    throw httpError(400, 'Identifiant de publication invalide.', 'INVALID_POST_ID');
  }
  const postRef = db.collection('posts').doc(postId);
  const favoriteRef = db.collection('users').doc(uid).collection('favorites').doc(postId);
  const post = await postRef.get();
  if (!post.exists) throw httpError(404, 'Publication introuvable.', 'POST_NOT_FOUND');
  const authorUid = post.data().authorUid;
  if (authorUid && await isBlockedEither(uid, authorUid)) {
    throw httpError(403, 'Cette action n’est pas autorisée.', 'USER_BLOCKED');
  }
  let favorited;
  await db.runTransaction(async tx => {
    const favorite = await tx.get(favoriteRef);
    favorited = !favorite.exists;
    if (favorited) {
      tx.create(favoriteRef, { postId, uid, createdAt: FieldValue.serverTimestamp() });
    } else {
      tx.delete(favoriteRef);
    }
  });
  return { favorited, postId };
}

export async function listFavorites(uid, limit = 50) {
  requireFirebase();

  const n = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const favoritesRef = db.collection('users').doc(uid).collection('favorites');
  const [snapshot, blocked] = await Promise.all([
    favoritesRef.orderBy('createdAt', 'desc').limit(n).get(),
    blockedIds(uid)
  ]);

  const favorites = await Promise.all(snapshot.docs.map(async favoriteDoc => {
    const postId = favoriteDoc.id;
    const postRef = db.collection('posts').doc(postId);
    const postSnap = await postRef.get();

    if (!postSnap.exists) return null;

    const data = postSnap.data();
    const authorUid = data.authorUid || data.author?.uid || '';
    if (authorUid && blocked.has(authorUid)) return null;

    const [userSnap, avatarSnap, likeSnap, ownLike, commentSnap] = await Promise.all([
      db.collection('users').doc(authorUid).get(),
      db.collection('avatars').doc(authorUid).get(),
      postRef.collection('likes').count().get(),
      postRef.collection('likes').doc(uid).get(),
      postRef.collection('comments').count().get()
    ]);

    const user = userSnap.exists ? userSnap.data() : (data.author || {});
    const avatar = avatarSnap.exists ? avatarSnap.data() : {};
    const photoURL = avatar.data
      ? `data:${avatar.contentType || 'image/webp'};base64,${avatar.data}`
      : user.photoURL || data.author?.photoURL || '';

    return {
      id: postId,
      author: cleanUser(authorUid, { ...(data.author || {}), ...user, photoURL }),
      text: data.text || '',
      photoData: data.photoData || null,
      photoMimeType: data.photoMimeType || null,
      createdAt: dateValue(data.createdAt),
      likesCount: likeSnap.data().count,
      commentsCount: commentSnap.data().count,
      likedByMe: ownLike.exists,
      favoritedByMe: true,
      favoritedAt: dateValue(favoriteDoc.data().createdAt)
    };
  }));

  return { favorites: favorites.filter(Boolean) };
}

export async function listComments(postId, limit = 30) {
  requireFirebase();
  const post = await db.collection('posts').doc(postId).get();
  if (!post.exists) throw httpError(404, 'Publication introuvable.', 'POST_NOT_FOUND');
  const snap = await post.ref.collection('comments').orderBy('createdAt', 'asc').limit(Math.min(Math.max(Number(limit) || 30, 1), 50)).get();
  return snap.docs.map(doc => ({ id: doc.id, ...doc.data(), createdAt: dateValue(doc.data().createdAt) }));
}
export async function addComment(uid, postId, text) {
  requireFirebase();
  const value = String(text || '').trim();
  if (!value || value.length > 2000) throw httpError(400, 'Commentaire vide ou trop long.', 'INVALID_COMMENT');
  const postRef = db.collection('posts').doc(postId);
  const post = await postRef.get();
  if (!post.exists) throw httpError(404, 'Publication introuvable.', 'POST_NOT_FOUND');
  if (await isBlockedEither(uid, post.data().authorUid)) throw httpError(403, 'Cette action n’est pas autorisée.', 'USER_BLOCKED');
  const user = await requireUser(uid);
  const ref = await postRef.collection('comments').add({ uid, author: cleanUser(uid, user), text: value, createdAt: FieldValue.serverTimestamp() });
  await postRef.update({ commentsCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() });
  if (post.data().authorUid !== uid) await notify(post.data().authorUid, { type: 'comment', actorUid: uid, postId, commentId: ref.id });
  return { id: ref.id, uid, author: cleanUser(uid, user), text: value, createdAt: Date.now() };
}
export async function searchUsers(uid, query) {
  requireFirebase();
  const q = String(query || '').trim().toLowerCase().replace(/^@/, '');
  if (q.length < 2) return [];
  const end = q + '\uf8ff';
  const index = db.collection('userSearch');
  const queries = await Promise.all([
    index.orderBy('firstNameLower').startAt(q).endAt(end).limit(15).get(),
    index.orderBy('lastNameLower').startAt(q).endAt(end).limit(15).get(),
    index.orderBy('usernameLower').startAt(q).endAt(end).limit(15).get()
  ]);
  const blocked = await blockedIds(uid);
  const map = new Map();
  queries.forEach(snap => snap.docs.forEach(doc => {
    if (doc.id !== uid && !blocked.has(doc.id)) {
      map.set(doc.id, cleanUser(doc.id, doc.data()));
    }
  }));

  return Promise.all([...map.entries()].slice(0, 30).map(async ([otherUid, user]) => {
    const pair = idPair(uid, otherUid);
    const [friendshipSnap, requestSnap] = await Promise.all([
      db.collection('friendships').doc(pair).get(),
      db.collection('friendRequests').doc(pair).get()
    ]);

    let relationship = 'none';
    if (friendshipSnap.exists && friendshipSnap.data().status === 'accepted') {
      relationship = 'friends';
    } else if (requestSnap.exists && requestSnap.data().status === 'pending') {
      relationship = requestSnap.data().fromUid === uid
        ? 'outgoing_pending'
        : 'incoming_pending';
    }

    return { ...user, relationship };
  }));
}
export async function sendFriendRequest(uid, targetUid) {
  requireFirebase();
  if (!targetUid || uid === targetUid) throw httpError(400, 'Destinataire invalide.', 'INVALID_FRIEND_TARGET');
  const pair = idPair(uid, targetUid), requestRef = db.collection('friendRequests').doc(pair), friendshipRef = db.collection('friendships').doc(pair);
  if (await isBlockedEither(uid, targetUid)) throw httpError(403, 'Cette action n’est pas autorisée.', 'USER_BLOCKED');
  const target = await requireUser(targetUid);
  const sender = await requireUser(uid);
  let result;
  await db.runTransaction(async tx => {
    const [request, friendship] = await Promise.all([tx.get(requestRef), tx.get(friendshipRef)]);
    if (friendship.exists && friendship.data().status === 'accepted') throw httpError(409, 'Vous êtes déjà amis.', 'ALREADY_FRIENDS');
    if (request.exists && request.data().status === 'pending') {
      if (request.data().fromUid === targetUid) { result = 'incoming'; return; }
      throw httpError(409, 'Une demande est déjà en attente.', 'REQUEST_PENDING');
    }
    tx.set(requestRef, { fromUid: uid, toUid: targetUid, status: 'pending', createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    result = 'sent';
  });
  if (result === 'sent') await notify(targetUid, { type: 'friend_request', actorUid: uid });
  return { status: result, recipient: cleanUser(targetUid, target), sender: cleanUser(uid, sender) };
}
export async function acceptFriendRequest(uid, otherUid) {
  requireFirebase();
  if (await isBlockedEither(uid, otherUid)) throw httpError(403, 'Cette action n’est pas autorisée.', 'USER_BLOCKED');
  const pair = idPair(uid, otherUid), reqRef = db.collection('friendRequests').doc(pair), friendshipRef = db.collection('friendships').doc(pair);
  await db.runTransaction(async tx => {
    const req = await tx.get(reqRef);
    if (!req.exists || req.data().status !== 'pending' || req.data().toUid !== uid) throw httpError(404, 'Demande entrante introuvable.', 'FRIEND_REQUEST_NOT_FOUND');
    tx.set(friendshipRef, { users: [uid, otherUid].sort(), status: 'accepted', createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    tx.update(reqRef, { status: 'accepted', acceptedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  });
  await notify(otherUid, { type: 'friend_accepted', actorUid: uid });
  return { status: 'accepted' };
}
export async function listFriends(uid) {
  requireFirebase();
  const snap = await db.collection('friendships').where('users', 'array-contains', uid).where('status', '==', 'accepted').limit(200).get();
  const ids = snap.docs.map(doc => doc.data().users.find(id => id !== uid)).filter(Boolean);
  const profiles = await Promise.all(ids.map(requireUser));
  return ids.map((id, i) => cleanUser(id, profiles[i]));
}
export async function listFriendRequests(uid) {
  requireFirebase();
  const snap = await db.collection('friendRequests').where('toUid', '==', uid).where('status', '==', 'pending').limit(50).get();
  return Promise.all(snap.docs.map(async doc => ({ id: doc.id, ...doc.data(), sender: cleanUser(doc.data().fromUid, await requireUser(doc.data().fromUid)) })));
}
async function requireConversationAccess(uid, otherUid) {
  if (await isBlockedEither(uid, otherUid)) {
    throw httpError(403, 'Cette action n’est pas autorisée.', 'USER_BLOCKED');
  }

  const pair = idPair(uid, otherUid);
  const [friendship, request] = await Promise.all([
    db.collection('friendships').doc(pair).get(),
    db.collection('friendRequests').doc(pair).get()
  ]);

  if (friendship.exists && friendship.data().status === 'accepted') {
    return { friends: true };
  }

  if (
    request.exists &&
    request.data().status === 'pending' &&
    request.data().firstMessageSent === true &&
    [request.data().fromUid, request.data().toUid].includes(uid) &&
    [request.data().fromUid, request.data().toUid].includes(otherUid)
  ) {
    return { friends: false, request: request.data() };
  }

  throw httpError(403, 'La messagerie est réservée aux amis ou aux invitations en attente avec premier message.', 'FRIENDS_ONLY');
}

export async function listMessages(uid, otherUid, limit = 40) {
  requireFirebase();
  await requireConversationAccess(uid, otherUid);

  const convoRef = db.collection('conversations').doc(idPair(uid, otherUid));
  const snap = await convoRef.collection('messages')
    .orderBy('createdAt', 'desc')
    .limit(Math.min(Math.max(Number(limit) || 40, 1), 100))
    .get();

  return snap.docs.reverse().map(doc => ({
    id: doc.id,
    ...doc.data(),
    createdAt: dateValue(doc.data().createdAt)
  }));
}

export async function markMessagesRead(uid, otherUid) {
  requireFirebase();
  await requireConversationAccess(uid, otherUid);

  const convoRef = db.collection('conversations').doc(idPair(uid, otherUid));
  const snap = await convoRef.collection('messages')
    .orderBy('createdAt', 'desc')
    .limit(100)
    .get();

  const unread = snap.docs.filter(doc =>
    doc.data().senderUid !== uid && !doc.data().readAt
  );

  if (unread.length) {
    const batch = db.batch();
    for (const doc of unread) {
      batch.update(doc.ref, {
        deliveredAt: doc.data().deliveredAt || FieldValue.serverTimestamp(),
        readAt: FieldValue.serverTimestamp()
      });
    }
    await batch.commit();
  }

  return { updated: unread.length };
}

export async function sendMessage(uid, otherUid, {
  text = '',
  imageData = null,
  imageMimeType = null
} = {}) {
  requireFirebase();

  const value = String(text || '').trim();

  if (value.length > 4000) {
    throw httpError(400, 'Message trop long.', 'INVALID_MESSAGE');
  }

  let image = null;

  if (imageData) {
    const match = typeof imageData === 'string'
      ? imageData.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/)
      : null;

    if (!match || match[1] !== imageMimeType) {
      throw httpError(400, 'Image invalide ou type incorrect.', 'INVALID_MESSAGE_IMAGE');
    }

    const bytes = Buffer.from(match[2], 'base64');

    if (
      !bytes.length ||
      bytes.length > 420_000 ||
      bytes.toString('base64') !== match[2]
    ) {
      throw httpError(413, 'Image trop volumineuse ou invalide.', 'MESSAGE_IMAGE_TOO_LARGE');
    }

    image = {
      imageData: match[0],
      imageMimeType: match[1]
    };
  } else if (imageMimeType) {
    throw httpError(400, 'Données de l’image manquantes.', 'INVALID_MESSAGE_IMAGE');
  }

  if (!value && !image) {
    throw httpError(400, 'Le message doit contenir du texte ou une image.', 'INVALID_MESSAGE');
  }

  if (await isBlockedEither(uid, otherUid)) {
    throw httpError(403, 'Cette action n’est pas autorisée.', 'USER_BLOCKED');
  }

  const sender = await requireUser(uid);
  const pair = idPair(uid, otherUid);
  const convoRef = db.collection('conversations').doc(pair);
  const messageRef = convoRef.collection('messages').doc();
  const friendshipRef = db.collection('friendships').doc(pair);
  const requestRef = db.collection('friendRequests').doc(pair);

  let acceptedAutomatically = false;

  await db.runTransaction(async tx => {
    const [friendship, request] = await Promise.all([
      tx.get(friendshipRef),
      tx.get(requestRef)
    ]);

    const isFriend =
      friendship.exists && friendship.data().status === 'accepted';

    if (!isFriend) {
      if (!request.exists || request.data().status !== 'pending') {
        throw httpError(403, 'Une invitation est nécessaire pour démarrer une conversation.', 'FRIENDS_ONLY');
      }

      const data = request.data();

      if (
        data.fromUid === uid &&
        data.toUid === otherUid &&
        data.firstMessageSent !== true
      ) {
        tx.update(requestRef, {
          firstMessageSent: true,
          firstMessageSentAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
      } else if (
        data.toUid === uid &&
        data.fromUid === otherUid &&
        data.firstMessageSent === true
      ) {
        tx.set(friendshipRef, {
          users: [uid, otherUid].sort(),
          status: 'accepted',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });

        tx.update(requestRef, {
          status: 'accepted',
          acceptedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });

        acceptedAutomatically = true;
      } else {
        throw httpError(403, 'En attente de la réponse à la première invitation.', 'FRIEND_REQUEST_PENDING');
      }
    }

    const preview = value
      ? value.slice(0, 140)
      : '📷 Image';

    tx.set(convoRef, {
      members: [uid, otherUid].sort(),
      updatedAt: FieldValue.serverTimestamp(),
      lastMessage: preview,
      lastSenderUid: uid
    }, { merge: true });

    tx.create(messageRef, {
      senderUid: uid,
      text: value,
      ...(image || {}),
      createdAt: FieldValue.serverTimestamp()
    });
  });

  if (acceptedAutomatically) {
    await notify(otherUid, { type: 'friend_accepted', actorUid: uid });
  }

  await notify(otherUid, {
    type: 'message',
    actorUid: uid,
    conversationId: convoRef.id,
    messageId: messageRef.id
  });

  return {
    id: messageRef.id,
    senderUid: uid,
    text: value,
    ...(image || {}),
    createdAt: Date.now(),
    sender: cleanUser(uid, sender)
  };
}
export async function listNotifications(uid, limit = 50) {
  requireFirebase();
  const snap = await db.collection('users').doc(uid).collection('notifications')
    .orderBy('createdAt', 'desc')
    .limit(Math.min(Math.max(Number(limit) || 50, 1), 100)).get();

  return Promise.all(snap.docs.map(async doc => {
    const data = doc.data();
    const actorUid = data.actorUid || '';
    let actor = null;

    if (actorUid) {
      try {
        const [user, avatarSnap] = await Promise.all([
          requireUser(actorUid),
          db.collection('avatars').doc(actorUid).get()
        ]);
        const avatar = avatarSnap.exists ? avatarSnap.data() : {};
        const photoURL = avatar.data
          ? `data:${avatar.contentType || 'image/webp'};base64,${avatar.data}`
          : user.photoURL || '';
        actor = cleanUser(actorUid, { ...user, photoURL });
      } catch {
        actor = cleanUser(actorUid, {});
      }
    }

    const actorName = actor
      ? [actor.firstName, actor.lastName].filter(Boolean).join(' ') || actor.username || 'Utilisateur Pal'
      : '';

    return {
      id: doc.id,
      ...data,
      ...(actor ? { actor, actorName, actorUsername: actor.username } : {}),
      createdAt: dateValue(data.createdAt)
    };
  }));
}
export async function markNotificationRead(uid, notificationId) {
  requireFirebase();
  const ref = db.collection('users').doc(uid).collection('notifications').doc(notificationId);
  const snap = await ref.get();
  if (!snap.exists) throw httpError(404, 'Notification introuvable.', 'NOTIFICATION_NOT_FOUND');
  await ref.update({ read: true, readAt: FieldValue.serverTimestamp() });
  return { read: true };
}
export async function listConversations(uid) {
  requireFirebase();
  const snap = await db.collection('conversations').where('members', 'array-contains', uid).limit(100).get();
  const entries = await Promise.all(snap.docs.map(async doc => {
    const data = doc.data();
    const otherUid = (data.members || []).find(member => member !== uid);
    if (!otherUid) return null;
    try {
      await requireConversationAccess(uid, otherUid);
    } catch {
      return null;
    }
    const [other, avatarSnap] = await Promise.all([
      requireUser(otherUid),
      db.collection('avatars').doc(otherUid).get()
    ]);

    const avatar = avatarSnap.exists ? avatarSnap.data() : {};
    const photoURL = avatar.data
      ? `data:${avatar.contentType || 'image/webp'};base64,${avatar.data}`
      : other.photoURL || '';

    return {
      id: doc.id,
      user: cleanUser(otherUid, { ...other, photoURL }),
      lastMessage: data.lastMessage || '',
      lastSenderUid: data.lastSenderUid || '',
      unread: Boolean(data.lastSenderUid && data.lastSenderUid !== uid) &&
        (await doc.ref.collection('messages').orderBy('createdAt', 'desc').limit(1).get())
          .docs.some(message => !message.data().readAt),
      updatedAt: dateValue(data.updatedAt)
    };
  }));
  return entries.filter(Boolean).sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function getPublicProfile(viewerUid, uid) {
  requireFirebase();
  if (viewerUid !== uid && await isBlockedEither(viewerUid, uid)) throw httpError(403, 'Ce profil n’est pas accessible.', 'USER_BLOCKED');

  const user = await requireUser(uid);
  const avatar = await db.collection('avatars').doc(uid).get();
  const pair = idPair(viewerUid, uid);

  let relationship = 'none';
  if (viewerUid === uid) {
    relationship = 'self';
  } else {
    const [friendshipSnap, requestSnap] = await Promise.all([
      db.collection('friendships').doc(pair).get(),
      db.collection('friendRequests').doc(pair).get()
    ]);

    if (friendshipSnap.exists && friendshipSnap.data().status === 'accepted') {
      relationship = 'friends';
    } else if (requestSnap.exists && requestSnap.data().status === 'pending') {
      relationship = requestSnap.data().fromUid === viewerUid
        ? 'outgoing_pending'
        : 'incoming_pending';
    }
  }

  const snap = await db.collection('posts')
    .where('authorUid', '==', uid)
    .orderBy('createdAt', 'desc')
    .limit(20)
    .get();

  const posts = snap.docs.map(doc => ({
    id: doc.id,
    ...doc.data(),
    createdAt: dateValue(doc.data().createdAt)
  }));

  return {
    user: cleanUser(uid, {
      ...user,
      photoURL: avatar.exists && avatar.data().data
        ? `data:${avatar.data().contentType || 'image/webp'};base64,${avatar.data().data}`
        : user.photoURL
    }),
    relationship,
    posts
  };
}

export async function declineFriendRequest(uid, otherUid) {
  requireFirebase();
  const ref = db.collection('friendRequests').doc(idPair(uid, otherUid));
  const snap = await ref.get();
  if (!snap.exists || snap.data().status !== 'pending' || snap.data().toUid !== uid) throw httpError(404, 'Demande entrante introuvable.', 'FRIEND_REQUEST_NOT_FOUND');
  await ref.update({ status: 'declined', declinedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  return { status: 'declined' };
}
export async function removeFriend(uid, otherUid) {
  requireFirebase();
  if (!otherUid || uid === otherUid) throw httpError(400, 'Utilisateur invalide.', 'INVALID_FRIEND_TARGET');
  const pair = idPair(uid, otherUid);
  const friendshipRef = db.collection('friendships').doc(pair);
  const requestRef = db.collection('friendRequests').doc(pair);
  const snap = await friendshipRef.get();
  if (!snap.exists || snap.data().status !== 'accepted') throw httpError(404, 'Relation d’amitié introuvable.', 'FRIENDSHIP_NOT_FOUND');
  await db.runTransaction(async tx => {
    const current = await tx.get(friendshipRef);
    if (current.exists && current.data().status === 'accepted') tx.delete(friendshipRef);
    tx.delete(requestRef);
  });
  return { removed: true };
}

export async function blockUser(uid, targetUid) {
  requireFirebase();
  if (!targetUid || uid === targetUid) throw httpError(400, 'Utilisateur invalide.', 'INVALID_BLOCK_TARGET');
  await requireUser(targetUid);
  const blockRef = db.collection('userBlocks').doc(`${uid}__${targetUid}`);
  const friendshipRef = db.collection('friendships').doc(idPair(uid, targetUid));
  const requestRef = db.collection('friendRequests').doc(idPair(uid, targetUid));
  await blockRef.set({ blockerUid: uid, blockedUid: targetUid, createdAt: FieldValue.serverTimestamp() });
  await db.runTransaction(async tx => {
    tx.delete(friendshipRef);
    tx.delete(requestRef);
  });
  return { blocked: true };
}
export async function unblockUser(uid, targetUid) {
  requireFirebase();
  const ref = db.collection('userBlocks').doc(`${uid}__${targetUid}`);
  await ref.delete();
  return { blocked: false };
}
export async function listBlockedUsers(uid) {
  requireFirebase();
  const snap = await db.collection('userBlocks').where('blockerUid', '==', uid).limit(500).get();
  return Promise.all(snap.docs.map(async doc => { const blockedUid = doc.data().blockedUid; return cleanUser(blockedUid, await requireUser(blockedUid)); }));
}
export async function reportContent(uid, { targetType, targetId, reason, details = '' }) {
  requireFirebase();
  const types = ['user', 'post', 'comment', 'message'];
  const reasons = ['spam', 'harassment', 'inappropriate', 'impersonation', 'other'];
  if (!types.includes(targetType) || !targetId || targetId.length > 160 || !reasons.includes(reason) || details.length > 1000) throw httpError(400, 'Signalement invalide.', 'INVALID_REPORT');
  const ref = await db.collection('moderationReports').add({ reporterUid: uid, targetType, targetId, reason, details: details.trim(), status: 'open', createdAt: FieldValue.serverTimestamp() });
  return { reportId: ref.id, submitted: true };
}

// STORIES — Photos visibles pendant 24 heures.
export async function createStory(uid, { photoData, photoMimeType }) {
  requireFirebase();

  const match = typeof photoData === 'string'
    ? photoData.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/)
    : null;

  if (!match || match[1] !== photoMimeType) {
    throw httpError(400, 'Photo de story invalide.', 'INVALID_STORY');
  }

  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 400_000 ||
      bytes.toString('base64') !== match[2]) {
    throw httpError(413, 'Photo de story trop volumineuse ou invalide.', 'STORY_IMAGE_TOO_LARGE');
  }

  const authorData = await requireUser(uid);
  const storyRef = db.collection('stories').doc();
  const now = Date.now();

  await storyRef.set({
    authorUid: uid,
    author: cleanUser(uid, authorData),
    photoData,
    photoMimeType,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: new Date(now + 24 * 60 * 60 * 1000)
  });

  return {
    id: storyRef.id,
    author: cleanUser(uid, authorData),
    photoData,
    photoMimeType,
    createdAt: now,
    expiresAt: now + 24 * 60 * 60 * 1000
  };
}

export async function getStories(uid) {
  requireFirebase();

  const [friends, blocked] = await Promise.all([
    listFriends(uid),
    blockedIds(uid)
  ]);

  const allowedUids = [uid, ...friends.map(friend => friend.uid)]
    .filter(id => !blocked.has(id));

  const batches = [];
  for (let i = 0; i < allowedUids.length; i += 30) {
    batches.push(allowedUids.slice(i, i + 30));
  }

  const snapshots = await Promise.all(batches.map(ids =>
    db.collection('stories')
      .where('authorUid', 'in', ids)
      .get()
  ));

  const now = Date.now();
  const grouped = new Map();

  for (const snapshot of snapshots) {
    for (const doc of snapshot.docs) {
      const data = doc.data();
      const expiresAt = dateValue(data.expiresAt);

      if (!expiresAt || expiresAt <= now) continue;

      if (!grouped.has(data.authorUid)) {
        grouped.set(data.authorUid, {
          author: cleanUser(data.authorUid, data.author || {}),
          stories: []
        });
      }

      grouped.get(data.authorUid).stories.push({
        id: doc.id,
        photoData: data.photoData,
        photoMimeType: data.photoMimeType,
        createdAt: dateValue(data.createdAt),
        expiresAt
      });
    }
  }

  const result = [...grouped.values()];
  for (const group of result) {
    group.stories.sort((a, b) => a.createdAt - b.createdAt);
  }

  result.sort((a, b) => {
    if (a.author.uid === uid) return -1;
    if (b.author.uid === uid) return 1;
    return b.stories[b.stories.length - 1].createdAt -
           a.stories[a.stories.length - 1].createdAt;
  });

  return { stories: result };
}

export async function deleteStory(uid, storyId) {
  requireFirebase();

  if (!storyId || typeof storyId !== 'string') {
    throw httpError(400, 'Identifiant de story invalide.', 'INVALID_STORY_ID');
  }

  const ref = db.collection('stories').doc(storyId);
  const snap = await ref.get();

  if (!snap.exists) {
    throw httpError(404, 'Story introuvable.', 'STORY_NOT_FOUND');
  }

  if (snap.data().authorUid !== uid) {
    throw httpError(403, 'Tu ne peux supprimer que tes propres stories.', 'STORY_FORBIDDEN');
  }

  await ref.delete();
  return { deleted: true };
}
