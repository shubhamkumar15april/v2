"use client";

import React, { createContext, useContext, useEffect, useState } from "react";

const OnlineStatusContext = createContext<boolean>(true);

export function OnlineStatusProvider({ children }: { children: React.ReactNode }) {
  const [online, setOnline] = useState<boolean>(true);

  useEffect(() => {
    const sync = () => {
      setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    };
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  return <OnlineStatusContext.Provider value={online}>{children}</OnlineStatusContext.Provider>;
}

export function useOnlineStatus(): boolean {
  return useContext(OnlineStatusContext);
}
