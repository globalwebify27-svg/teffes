import { io, Socket } from "socket.io-client";

let socket: Socket | null = null;

const resolveSocketUrl = (): string => {
  let serverUrl = "http://localhost:5000";
  if (typeof window !== "undefined") {
    if (window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
      serverUrl = window.location.origin;
    }
  }
  if (process.env.NEXT_PUBLIC_SOCKET_URL && !process.env.NEXT_PUBLIC_SOCKET_URL.includes("localhost")) {
    serverUrl = process.env.NEXT_PUBLIC_SOCKET_URL;
  } else if (process.env.NEXT_PUBLIC_API_URL && !process.env.NEXT_PUBLIC_API_URL.includes("localhost")) {
    serverUrl = process.env.NEXT_PUBLIC_API_URL.replace("/api", "");
  }
  return serverUrl;
};

export const getSocket = (): Socket => {
  if (!socket) {
    const serverUrl = resolveSocketUrl();

    socket = io(serverUrl, {
      transports: ["websocket", "polling"],
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      withCredentials: true,
      autoConnect: true,
      auth: (cb) => {
        const token = typeof window !== "undefined" ? localStorage.getItem("accessToken") : null;
        cb({ token: token || "" });
      },
    });

    socket.on("connect", () => {
      console.log("[Socket.IO Client] Connected to server:", socket?.id);
    });

    socket.on("connect_error", (err) => {
      console.warn("[Socket.IO Client] Connection warning:", err.message);
    });
  }

  return socket;
};

/**
 * Re-authenticates the shared Socket.IO connection after login, token refresh, or logout.
 */
export const reconnectSocketWithAuth = (): void => {
  if (!socket) return;
  const hasToken = typeof window !== "undefined" && Boolean(localStorage.getItem("accessToken"));
  socket.disconnect();
  if (hasToken) {
    socket.connect();
  }
};
