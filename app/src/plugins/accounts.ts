/**
 * accounts：账号注册。
 *
 * Chatto 的注册是邮件优先的三步流程：
 *   1. POST /auth/register          { email }                       → 发送六位验证码
 *   2. POST /auth/register/verify-code { email, code }               → completionToken
 *   3. POST /auth/register/complete { token, login, password, … }    → bearer 会话
 * 完成后直接把会话交给 transport 接入。
 */

import type { Server } from '@chatto/client';
import { directBearerSession } from '@chatto/client/auth/bearerSession';
import type { Plugin } from '../kernel/plugins';
import type { Transport } from './transport-chatto';

export type CompleteRegistrationInput = {
  token: string;
  login: string;
  password: string;
  passwordConfirmation: string;
};

export type DirectRegisterInput = {
  login: string;
  password: string;
  displayName?: string;
  email?: string;
};

export type AccountsService = {
  /**
   * ChatCraft 注册：用户名 + 密码直接建号，同一邮箱可对应多个账号。
   * 走本机网关的 /chatcraft-api/register（它用 operator API 建号，不绑验证邮箱）。
   */
  register(serverUrl: string, input: DirectRegisterInput): Promise<void>;
  /** 第一步：请求验证码邮件。 */
  requestCode(serverUrl: string, email: string): Promise<void>;
  /** 第二步：校验验证码，返回 completionToken。 */
  verifyCode(serverUrl: string, email: string, code: string): Promise<string>;
  /** 第三步：完成注册并登录。 */
  complete(serverUrl: string, input: CompleteRegistrationInput): Promise<Server>;
};

/** 服务端英文错误 → 中文提示。未收录的原文照显。 */
const ERROR_TEXT: Record<string, string> = {
  'A valid email address is required': '请输入有效的邮箱地址',
  'A valid email address and verification code are required': '请输入邮箱和验证码',
  'Invalid or expired registration code': '验证码无效或已过期',
  'Passwords do not match': '两次输入的密码不一致',
  'Username is already taken': '用户名已被占用',
  'This email address is already in use': '该邮箱已被使用',
  'This username is not available': '该用户名不可用',
  'Registration is disabled': '服务器未开放注册',
  'Email delivery is not configured': '服务器未配置邮件发送，无法注册',
  'Failed to send email': '验证码邮件发送失败'
};

async function postJson(origin: string, path: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(new URL(path, origin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    credentials: 'omit'
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const raw = typeof data.error === 'string' ? data.error : `请求失败（${response.status}）`;
    throw new Error(ERROR_TEXT[raw] ?? raw);
  }
  return data;
}

function originOf(serverUrl: string): string {
  return new URL(serverUrl).origin;
}

export const accounts: Plugin = {
  manifest: { id: 'accounts', version: '0.1.0' },
  setup({ kernel, provide }) {
    provide('accounts', {
      async register(serverUrl, input) {
        const origin = originOf(serverUrl);
        const response = await fetch(`${origin}/chatcraft-api/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
          credentials: 'omit'
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (!response.ok) {
          throw new Error(typeof data.error === 'string' ? data.error : `注册失败（${response.status}）`);
        }
      },
      async requestCode(serverUrl, email) {
        await postJson(originOf(serverUrl), '/auth/register', { email: email.trim() });
      },
      async verifyCode(serverUrl, email, code) {
        const data = await postJson(originOf(serverUrl), '/auth/register/verify-code', {
          email: email.trim(),
          code: code.trim()
        });
        const token = data.completionToken;
        if (typeof token !== 'string' || token === '') throw new Error('服务器未返回注册令牌');
        return token;
      },
      async complete(serverUrl, input) {
        const origin = originOf(serverUrl);
        const data = await postJson(origin, '/auth/register/complete', input);
        const credentials = directBearerSession(data);
        if (!credentials) throw new Error('注册成功，但服务器未返回会话');
        const transport = kernel.services.resolve<Transport>('transport');
        return transport.adopt(origin, credentials);
      }
    } satisfies AccountsService);
  }
};
