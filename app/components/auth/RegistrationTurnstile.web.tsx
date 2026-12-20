import React from 'react';

import { AuthMessage } from './AuthScreen';

type RegistrationTurnstileProps = {
  onTokenChange: (token: string) => void;
  resetVersion: number;
};

/** The native WebView challenge is not available on web; fail closed instead of bypassing W02. */
export default function RegistrationTurnstile(_props: RegistrationTurnstileProps) {
  return (
    <AuthMessage
      message="此客户端尚未接入浏览器安全验证。请使用 LuckRead 注册网页完成安全验证。"
      variant="info"
    />
  );
}
