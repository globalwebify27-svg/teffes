const { Server } = require('socket.io');
const { updateDoc } = require('./lib/firestore');
const { resolveUserFromJwt } = require('./middlewares/auth');
const { getOrderById: getOrderByIdFS } = require('./services/firestore/order.firestore.service');

let io = null;

const CLOSED_TRACKING_STATUSES = new Set(['Delivered', 'Cancelled', 'Rejected']);

const clean10Phone = (val) => String(val || '').replace(/\D/g, '').slice(-10);

const storesMatch = (storeA, storeB) => {
  const a = String(storeA || '').trim();
  const b = String(storeB || '').trim();
  if (!a || !b) return false;
  if (a === b) return true;
  return (a === 'S002' || a === 'S004') && (b === 'S002' || b === 'S004');
};

const authorizeOrderRoomAccess = async (user, rawOrderId) => {
  if (!user || !rawOrderId) return { allowed: false, reason: 'Unauthorized' };
  const raw = String(rawOrderId).trim();
  const cleanOrderId = raw.startsWith('order:') ? raw.slice(6).trim() : raw;
  if (!cleanOrderId) return { allowed: false, reason: 'Invalid order ID' };

  const order = await getOrderByIdFS(cleanOrderId).catch(() => null);
  if (!order) {
    return { allowed: false, reason: 'Order not found or unauthorized' };
  }

  const role = String(user.role || '').toLowerCase();
  const uid = String(user.id || user._id || '').trim();
  const uPhone = clean10Phone(user.phone);
  const uEmail = String(user.email || '').trim().toLowerCase();

  if (role === 'superadmin' || role === 'admin') {
    return { allowed: true, cleanOrderId, order };
  }

  if (role === 'storeadmin') {
    const adminStore = String(user.storeId || '').trim();
    if (adminStore === 'all' || !order.storeId || storesMatch(adminStore, order.storeId)) {
      return { allowed: true, cleanOrderId, order };
    }
    return { allowed: false, reason: 'Store Admin is not authorized for another store order' };
  }

  if (role === 'rider') {
    if (CLOSED_TRACKING_STATUSES.has(order.status)) {
      return { allowed: false, reason: 'Cannot join tracking room for inactive or closed order' };
    }
    const orderRiderId = String(order.rider?.riderId || order.rider?.id || '').trim();
    const orderRiderPhone = clean10Phone(order.rider?.phone);
    const isAssigned =
      (uid && orderRiderId && uid === orderRiderId) ||
      (uPhone && orderRiderPhone && uPhone === orderRiderPhone);
    if (!isAssigned) {
      return { allowed: false, reason: 'Rider is only authorized for their assigned active orders' };
    }
    return { allowed: true, cleanOrderId, order };
  }

  // Customer (default non-privileged user): strictly own order only
  const orderCustomerId = String(order.customer?.userId || order.userId || '').trim();
  const orderCustomerPhone = clean10Phone(order.customer?.phone || order.customerPhone);
  const orderCustomerEmail = String(order.customer?.email || '').trim().toLowerCase();
  const isOwner =
    (uid && orderCustomerId && uid === orderCustomerId) ||
    (uPhone && orderCustomerPhone && uPhone === orderCustomerPhone) ||
    (uEmail && orderCustomerEmail && uEmail === orderCustomerEmail);

  if (!isOwner) {
    return { allowed: false, reason: 'Customer is not authorized to join another user order room' };
  }
  return { allowed: true, cleanOrderId, order };
};

const authorizeStoreRoomAccess = (user, rawStoreId) => {
  if (!user || !rawStoreId) return { allowed: false, reason: 'Unauthorized' };
  const raw = String(rawStoreId).trim();
  const cleanStoreId = raw.startsWith('store:') ? raw.slice(6).trim() : raw;
  if (!cleanStoreId) return { allowed: false, reason: 'Invalid store ID' };

  const role = String(user.role || '').toLowerCase();
  if (role === 'superadmin' || role === 'admin') {
    return { allowed: true, cleanStoreId };
  }
  if (role === 'storeadmin') {
    const adminStore = String(user.storeId || '').trim();
    if (adminStore === 'all' || storesMatch(adminStore, cleanStoreId)) {
      return { allowed: true, cleanStoreId };
    }
    return { allowed: false, reason: 'Store Admin cannot join another store room' };
  }
  return { allowed: false, reason: 'Only authorized store or admin users may join store rooms' };
};

const authorizeRoleRoomAccess = (user, rawRole) => {
  if (!user || !rawRole) return { allowed: false, reason: 'Unauthorized' };
  const raw = String(rawRole).trim().toLowerCase();
  const cleanRole = raw.startsWith('role:') ? raw.slice(5).trim() : raw;
  if (!cleanRole) return { allowed: false, reason: 'Invalid role' };

  const userRole = String(user.role || '').toLowerCase();
  if (userRole === 'superadmin' || userRole === 'admin') {
    if (['superadmin', 'admin', 'storeadmin'].includes(cleanRole)) {
      return { allowed: true, cleanRole };
    }
    return { allowed: false, reason: 'Unsupported role room' };
  }
  if (userRole === 'storeadmin' && cleanRole === 'storeadmin') {
    return { allowed: true, cleanRole };
  }
  if ((userRole === 'rider' || userRole === 'customer') && cleanRole === userRole) {
    return { allowed: true, cleanRole };
  }
  return { allowed: false, reason: `User role '${userRole}' is not authorized to join 'role:${cleanRole}'` };
};

const authorizeUserRoomAccess = (user, rawUserId) => {
  if (!user || !rawUserId) return { allowed: false, reason: 'Unauthorized' };
  const raw = String(rawUserId).trim();
  const cleanUserId = raw.startsWith('user:') ? raw.slice(5).trim() : raw;
  if (!cleanUserId) return { allowed: false, reason: 'Invalid user ID' };

  const role = String(user.role || '').toLowerCase();
  const uid = String(user.id || user._id || '').trim();
  if (role === 'superadmin' || role === 'admin' || (uid && uid === cleanUserId)) {
    return { allowed: true, cleanUserId };
  }
  return { allowed: false, reason: 'Not authorized to join another user personal room' };
};

const initSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => callback(null, true),
      credentials: true,
      methods: ['GET', 'POST', 'PATCH'],
    },
    pingTimeout: 20000,
    pingInterval: 10000,
    transports: ['websocket', 'polling'],
  });

  // Strict JWT Handshake Authentication
  io.use(async (socket, next) => {
    try {
      const authHeader = socket.handshake?.headers?.authorization;
      const bearerToken =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : '';
      const handshakeToken =
        socket.handshake?.auth?.token ||
        bearerToken ||
        socket.handshake?.query?.token ||
        '';

      if (!handshakeToken || typeof handshakeToken !== 'string') {
        return next(new Error('Unauthorized: JWT authentication token required'));
      }

      const user = await resolveUserFromJwt(handshakeToken);
      if (!user) {
        return next(new Error('Unauthorized: Invalid or inactive JWT user'));
      }

      socket.data.user = user;
      return next();
    } catch (err) {
      return next(new Error(`Unauthorized: ${err.message || 'Invalid or expired JWT token'}`));
    }
  });

  io.on('connection', (socket) => {
    const authUser = socket.data.user;
    console.log(`[Socket.IO] Authenticated client connected: ${socket.id} (${authUser?.role || 'user'})`);

    const rejectRoomJoin = (event, target, reason, ack) => {
      console.warn(
        `[Socket.IO] Rejected ${event} (${target}) for user=${authUser?.id || authUser?._id} role=${authUser?.role}: ${reason}`
      );
      socket.emit('room:error', { event, target, message: reason });
      if (typeof ack === 'function') {
        ack({ ok: false, error: reason });
      }
    };

    const handleJoinOrder = async (orderId, ack) => {
      const check = await authorizeOrderRoomAccess(authUser, orderId);
      if (!check.allowed) {
        return rejectRoomJoin('join:order', orderId, check.reason, ack);
      }
      const room = `order:${check.cleanOrderId}`;
      socket.join(room);
      console.log(`[Socket.IO] Socket ${socket.id} joined room ${room}`);
      if (typeof ack === 'function') ack({ ok: true, room });
    };

    const handleJoinStore = (storeId, ack) => {
      const check = authorizeStoreRoomAccess(authUser, storeId);
      if (!check.allowed) {
        return rejectRoomJoin('join:store', storeId, check.reason, ack);
      }
      const room = `store:${check.cleanStoreId}`;
      socket.join(room);
      if (check.cleanStoreId === 'S004' || check.cleanStoreId === 'S002') {
        socket.join('store:S004');
        socket.join('store:S002');
      }
      console.log(`[Socket.IO] Socket ${socket.id} joined store room ${room}`);
      if (typeof ack === 'function') ack({ ok: true, room });
    };

    const handleJoinRole = (role, ack) => {
      const check = authorizeRoleRoomAccess(authUser, role);
      if (!check.allowed) {
        return rejectRoomJoin('join:role', role, check.reason, ack);
      }
      const room = `role:${check.cleanRole}`;
      socket.join(room);
      console.log(`[Socket.IO] Socket ${socket.id} joined role room ${room}`);
      if (typeof ack === 'function') ack({ ok: true, room });
    };

    const handleJoinUser = (userId, ack) => {
      const check = authorizeUserRoomAccess(authUser, userId);
      if (!check.allowed) {
        return rejectRoomJoin('join:user', userId, check.reason, ack);
      }
      const room = `user:${check.cleanUserId}`;
      socket.join(room);
      console.log(`[Socket.IO] Socket ${socket.id} joined user room ${room}`);
      if (typeof ack === 'function') ack({ ok: true, room });
    };

    // Universal room join enforces prefix-specific authorization (never allows blind joins)
    socket.on('join', async (rawRoom, ack) => {
      const room = String(rawRoom || '').trim();
      if (room.startsWith('order:')) return handleJoinOrder(room, ack);
      if (room.startsWith('store:')) return handleJoinStore(room, ack);
      if (room.startsWith('role:')) return handleJoinRole(room, ack);
      if (room.startsWith('user:')) return handleJoinUser(room, ack);
      return rejectRoomJoin('join', rawRoom, 'Unauthorized or invalid room prefix', ack);
    });

    socket.on('leave', (room) => {
      if (room) {
        socket.leave(room);
        console.log(`[Socket.IO] Socket ${socket.id} left room ${room}`);
      }
    });

    socket.on('join:store', (storeId, ack) => handleJoinStore(storeId, ack));

    socket.on('leave:store', (storeId) => {
      if (storeId) {
        const room = String(storeId).startsWith('store:') ? storeId : `store:${storeId}`;
        socket.leave(room);
        console.log(`[Socket.IO] Socket ${socket.id} left store room ${room}`);
      }
    });

    socket.on('join:role', (role, ack) => handleJoinRole(role, ack));

    socket.on('join:order', (orderId, ack) => handleJoinOrder(orderId, ack));

    socket.on('leave:order', (orderId) => {
      if (orderId) {
        const room = String(orderId).startsWith('order:') ? orderId : `order:${orderId}`;
        socket.leave(room);
        console.log(`[Socket.IO] Socket ${socket.id} left room ${room}`);
      }
    });

    socket.on('join:user', (userId, ack) => handleJoinUser(userId, ack));

    socket.on('leave:user', (userId) => {
      if (userId) {
        const room = `user:${userId}`;
        socket.leave(room);
        console.log(`[Socket.IO] Socket ${socket.id} left user room ${room}`);
      }
    });

    // Rider updates their live GPS location via Socket (strictly restricted to assigned active rider or admin)
    const handleRiderLocationUpdate = async (data, ack) => {
      try {
        const { orderId, lat, lng, latitude, longitude, eta, riderId } = data || {};
        const finalLat = lat !== undefined ? lat : latitude;
        const finalLng = lng !== undefined ? lng : longitude;

        if (!orderId || finalLat === undefined || finalLng === undefined) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Missing orderId or coordinates' });
          return;
        }

        const role = String(authUser?.role || '').toLowerCase();
        if (!['rider', 'superadmin', 'admin'].includes(role)) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Unauthorized role for rider location broadcast' });
          return;
        }

        const order = await getOrderByIdFS(String(orderId).trim()).catch(() => null);
        if (!order || CLOSED_TRACKING_STATUSES.has(order.status)) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Order not active for tracking' });
          return;
        }

        if (role === 'rider') {
          const uid = String(authUser.id || authUser._id || '').trim();
          const uPhone = clean10Phone(authUser.phone);
          const oRiderId = String(order.rider?.riderId || order.rider?.id || '').trim();
          const oRiderPhone = clean10Phone(order.rider?.phone);
          const isAssigned = (uid && oRiderId === uid) || (uPhone && oRiderPhone === uPhone);
          if (!isAssigned) {
            if (typeof ack === 'function') ack({ ok: false, error: 'Rider not assigned to this order' });
            return;
          }
        }

        const nowIso = new Date().toISOString();
        const locationPayload = {
          orderId: order.orderId || orderId,
          riderId: riderId || authUser?.id || '',
          latitude: Number(finalLat),
          longitude: Number(finalLng),
          lat: Number(finalLat),
          lng: Number(finalLng),
          eta: eta || '12 mins',
          timestamp: nowIso,
          updatedAt: nowIso,
        };

        const publicOrderId = order.orderId || orderId;
        const orderDocId = order.id || order._id || orderId;
        const rooms = new Set([`order:${publicOrderId}`]);
        if (orderDocId && orderDocId !== publicOrderId) rooms.add(`order:${orderDocId}`);
        rooms.forEach((room) => {
          io.to(room).emit('rider:location:update', locationPayload);
          io.to(room).emit('rider:location_changed', locationPayload);
        });

        await updateDoc('orders', orderDocId, {
          'rider.lat': Number(finalLat),
          'rider.lng': Number(finalLng),
          'rider.lastLocationUpdatedAt': nowIso,
          updatedAt: nowIso,
        }).catch((err) => console.warn('[Socket.IO] Firestore location update warn:', err.message));
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        console.error('[Socket.IO] rider location update error:', err);
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    };

    socket.on('rider:update_location', handleRiderLocationUpdate);
    socket.on('rider:location:update', handleRiderLocationUpdate);

    socket.on('disconnect', () => {
      console.log(`[Socket.IO] Client disconnected: ${socket.id}`);
    });
  });

  return io;
};

const getIO = () => {
  return io;
};

const emitOrderStatusUpdate = (orderId, order) => {
  if (!io || !order) return;

  const resolvedPublicId = order.orderId || orderId;
  const resolvedDocId = order.id || order._id || orderId;
  const customerUserId = order.customer?.userId;

  const payload = {
    orderId: resolvedPublicId,
    id: resolvedDocId,
    status: order.status,
    order,
    updatedAt: new Date().toISOString(),
  };

  // Collect all unique order-specific rooms so whichever identifier the client joined, it arrives
  const targetRooms = new Set();
  if (orderId) {
    targetRooms.add(`order:${orderId}`);
    targetRooms.add(String(orderId));
  }
  if (resolvedPublicId) {
    targetRooms.add(`order:${resolvedPublicId}`);
    targetRooms.add(String(resolvedPublicId));
  }
  if (resolvedDocId) {
    targetRooms.add(`order:${resolvedDocId}`);
    targetRooms.add(String(resolvedDocId));
  }
  if (customerUserId) {
    targetRooms.add(`user:${customerUserId}`);
  }

  // Targeted emission: Only clients in this order's rooms or the customer's personal room receive status events
  targetRooms.forEach((r) => {
    io.to(r).emit('order:status_changed', payload);
    io.to(r).emit('order:status_updated', payload);
  });

  // Store Admin store room emission for live orders tab refresh
  if (order.storeId) {
    const refreshPayload = {
      orderId: resolvedPublicId,
      id: resolvedDocId,
      status: order.status,
      storeId: order.storeId,
    };
    io.to(`store:${order.storeId}`).emit('orders:refreshed', refreshPayload);
    io.to(`store:${order.storeId}`).emit('order:status_updated', payload);
    io.to(`store:${order.storeId}`).emit('order:status_changed', payload);
    if (order.storeId === 'S004') {
      io.to('store:S002').emit('orders:refreshed', refreshPayload);
      io.to('store:S002').emit('order:status_updated', payload);
      io.to('store:S002').emit('order:status_changed', payload);
    } else if (order.storeId === 'S002') {
      io.to('store:S004').emit('orders:refreshed', refreshPayload);
      io.to('store:S004').emit('order:status_updated', payload);
      io.to('store:S004').emit('order:status_changed', payload);
    }
  }

  // General broadcast so any active store admin session on any device updates instantly
  io.emit('orders:refreshed', {
    orderId: resolvedPublicId,
    id: resolvedDocId,
    status: order.status,
    storeId: order.storeId,
  });

  // Super Admin room emission
  io.to('role:superadmin').emit('orders:refreshed', {
    orderId: resolvedPublicId,
    id: resolvedDocId,
    status: order.status,
    storeId: order.storeId,
  });
};

const emitWalletUpdate = (userId, balance, transaction) => {
  if (!io) return;
  const room = `user:${userId}`;
  io.to(room).emit('wallet:updated', {
    userId: userId.toString(),
    balance,
    transaction,
    updatedAt: new Date().toISOString(),
  });
  // Also emit general broadcast event so active sessions receive it
  io.emit('wallet:balance_changed', {
    userId: userId.toString(),
    balance,
    transaction,
  });
};

const emitOrderCreated = (order) => {
  if (!io) return;
  const payload = {
    orderId: order.orderId,
    amount: order.amount,
    customerName: order.customer?.name || 'Customer',
    storeId: order.storeId,
    status: order.status,
    fulfillmentType: order.fulfillmentType,
    itemsCount: order.items?.length || 0,
    createdAt: order.createdAt || new Date().toISOString(),
    order,
  };

  // Targeted store room emission (Store Admin of this specific store only)
  if (order.storeId) {
    const storeRoom = `store:${order.storeId}`;
    io.to(storeRoom).emit('order:created', payload);
    if (order.storeId === 'S004') {
      io.to('store:S002').emit('order:created', payload);
    } else if (order.storeId === 'S002') {
      io.to('store:S004').emit('order:created', payload);
    }
  }

  // Super Admin room emission
  io.to('role:superadmin').emit('order:created', payload);

  // General feed for dashboard statistics live refresh (does not trigger audio alarm)
  io.emit('orders:refreshed', { orderId: order.orderId, storeId: order.storeId, status: order.status });
};

const emitInventoryUpdate = (storeId, data) => {
  if (!io) return;
  const payload = {
    storeId,
    data,
    updatedAt: new Date().toISOString(),
  };

  // Targeted store room emission
  if (storeId) {
    const storeRoom = storeId.startsWith('store:') ? storeId : `store:${storeId}`;
    io.to(storeRoom).emit('inventory:updated', payload);
  }

  // Super Admin room emission
  io.to('role:superadmin').emit('inventory:updated', payload);

  // General feed so any active store admin dashboard tab refreshes instantly
  io.emit('inventory:updated', payload);
};

const emitReturnCreated = (returnRequest, order = {}) => {
  if (!io) return;
  const storeId = returnRequest.storeId || order.storeId || 'S001';
  const payload = {
    requestId: returnRequest.requestId,
    orderId: returnRequest.orderId,
    customer: returnRequest.customer,
    phone: returnRequest.phone,
    reason: returnRequest.reason,
    refundAmount: returnRequest.refundAmount,
    storeId,
    createdAt: returnRequest.createdAt || new Date().toISOString(),
    returnRequest,
  };

  // Targeted store room emission
  if (storeId) {
    const storeRoom = `store:${storeId}`;
    io.to(storeRoom).emit('return:created', payload);
    if (storeId === 'S004') {
      io.to('store:S002').emit('return:created', payload);
    } else if (storeId === 'S002') {
      io.to('store:S004').emit('return:created', payload);
    }
  }

  // Super Admin room emission
  io.to('role:superadmin').emit('return:created', payload);

  // General feed for store admin audio alarm and real-time dashboard refresh
  io.emit('return:created', payload);
  io.emit('returns:refreshed', payload);
};

const emitStoreRiderLocation = (storeIdsOrId, payload) => {
  if (!io || !storeIdsOrId || !payload) return;
  const rawList = Array.isArray(storeIdsOrId) || storeIdsOrId instanceof Set
    ? Array.from(storeIdsOrId)
    : [storeIdsOrId];

  const targetRooms = new Set();
  for (const rawId of rawList) {
    const sid = rawId ? String(rawId).trim() : '';
    if (!sid || sid === 'all') continue;
    targetRooms.add(sid.startsWith('store:') ? sid : `store:${sid}`);
    if (sid === 'S004' || sid === 'S002') {
      targetRooms.add('store:S004');
      targetRooms.add('store:S002');
    }
  }

  targetRooms.forEach((room) => {
    io.to(room).emit('store:rider:location_changed', payload);
  });
  io.to('role:superadmin').emit('store:rider:location_changed', payload);
};

module.exports = {
  initSocket,
  getIO,
  emitOrderStatusUpdate,
  emitOrderCreated,
  emitWalletUpdate,
  emitInventoryUpdate,
  emitReturnCreated,
  emitStoreRiderLocation,
};
