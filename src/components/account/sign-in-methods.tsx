/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Plug, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import Notice from "@/components/ui/notice";
import {
  confirmTwoFactorSetup,
  linkProvider,
  removeTwoFactor,
  startTwoFactorSetup,
  unlinkProvider,
  type SignInMethodResult,
} from "@/lib/account/sign-in-actions";
import { canSignInWith } from "@/lib/auth/settings";

export interface SignInMethodsView {
  hasPassword: boolean;
  passwordOffered: boolean;
  /** Every option the sign-in page offers, by id. */
  offeredIds: string[];
  providers: {
    id: string;
    label: string;
    icon: string | null;
    offered: boolean;
    linked: boolean;
    linkedEmail: string | null;
  }[];
  twoFactor: { on: boolean; broken: boolean; since: string | null; required: boolean };
  /** `?link=` after a link round trip. */
  linkOutcome: string | null;
  linkProviderLabel: string | null;
}

const LINK_OUTCOMES: Record<string, (label: string) => { tone: "success" | "danger"; text: string }> = {
  linked: (l) => ({ tone: "success", text: `${l} is linked. You can sign in with it now.` }),
  "identity-in-use": (l) => ({ tone: "danger", text: `That ${l} account is already linked to someone else here.` }),
  "already-linked": (l) => ({
    tone: "danger",
    text: `You already have a different ${l} account linked. Unlink it first to link this one.`,
  }),
  "signed-out": (l) => ({ tone: "danger", text: `You were signed out while linking ${l}. Sign in and try again.` }),
  unavailable: () => ({ tone: "danger", text: "That sign-in option isn't available." }),
};

/**
 * Account > Sign-in methods: the ways this person can sign in (a password,
 * each provider the install offers), and their second factor.
 */
export default function SignInMethods({ view }: { view: SignInMethodsView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(() => {
    if (!view.linkOutcome) return null;
    const outcome = LINK_OUTCOMES[view.linkOutcome];
    return outcome ? outcome(view.linkProviderLabel ?? "That provider") : null;
  });

  function run(action: () => Promise<SignInMethodResult>, after?: () => void) {
    setMessage(null);
    start(async () => {
      const result = await action();
      setMessage(result.ok ? { tone: "success", text: result.message } : { tone: "danger", text: result.error });
      if (result.ok) {
        after?.();
        router.refresh();
      }
    });
  }

  const linkedIds = view.providers.filter((p) => p.linked).map((p) => p.id);
  const access = { hasPassword: view.hasPassword, providers: linkedIds };
  const canLose = (id: string) =>
    canSignInWith({ ...access, providers: linkedIds.filter((p) => p !== id) }, view.offeredIds);

  return (
    <div className="space-y-6 md:w-1/2">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <Card>
        <CardHeader
          title="Sign-in methods"
          description="The ways you can sign in. Link a provider to sign in with it instead of your password."
        />
        <CardBody>
          <ul className="divide-y divide-border">
            <li className="flex items-center gap-3 py-3 first:pt-0">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground">
                <KeyRound className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-foreground">Email and password</span>
                <span className="block text-xs text-muted-foreground">
                  {view.hasPassword ? "Set. Change it above." : "No password set. Set one above."}
                  {!view.passwordOffered && " Password sign-in is turned off on this install."}
                </span>
              </span>
            </li>
            {view.providers.map((p) => {
              const lastWay = p.linked && !canLose(p.id);
              return (
                <li key={p.id} className="flex items-center gap-3 py-3 last:pb-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border text-muted-foreground">
                    {p.icon ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.icon} alt="" className="h-5 w-5" />
                    ) : (
                      <Plug className="h-4 w-4" aria-hidden />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-foreground">{p.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {p.linked ? `Linked${p.linkedEmail ? ` as ${p.linkedEmail}` : ""}` : "Not linked"}
                      {!p.offered && " · not offered for sign-in right now"}
                    </span>
                  </span>
                  {p.linked ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={pending || lastWay}
                      title={lastWay ? "It's your only way to sign in." : undefined}
                      onClick={() => run(() => unlinkProvider(p.id))}
                    >
                      Unlink
                    </Button>
                  ) : p.offered ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={pending}
                      onClick={() => start(() => linkProvider(p.id))}
                    >
                      Link
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {view.providers.length === 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              No other way to sign in is offered on this install yet.
            </p>
          )}
        </CardBody>
      </Card>

      <TwoFactorSection view={view} pending={pending} run={run} />
    </div>
  );
}

function TwoFactorSection({
  view,
  pending,
  run,
}: {
  view: SignInMethodsView;
  pending: boolean;
  run: (action: () => Promise<SignInMethodResult>, after?: () => void) => void;
}) {
  const [setup, setSetup] = useState<{ qrSvg: string | null; manualKey: string | null } | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [starting, startSetup] = useTransition();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [removing, setRemoving] = useState(false);
  const { on, broken, since, required } = view.twoFactor;

  function begin() {
    setSetupError(null);
    startSetup(async () => {
      const result = await startTwoFactorSetup();
      if (result.ok) setSetup({ qrSvg: result.qrSvg, manualKey: result.manualKey });
      else setSetupError(result.error);
    });
  }
  const reset = () => {
    setSetup(null);
    setRemoving(false);
    setCode("");
    setPassword("");
  };

  return (
    <Card>
      <CardHeader
        title="Two-factor authentication"
        description="After you sign in with your password, also ask for a code from an authenticator app on your phone."
        right={
          on ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> On
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">Off</span>
          )
        }
      />
      <CardBody className="space-y-4">
        {setupError && <Notice tone="danger">{setupError}</Notice>}
        {broken && (
          <Notice tone="warning">
            Your authenticator app can&apos;t be checked any more. Ask an administrator to reset it, then set it up
            again.
          </Notice>
        )}
        {required && !on && (
          <Notice tone="info">
            An administrator requires it for your account. You&apos;ll be asked to set it up the next time you sign
            in with your password, or set it up now.
          </Notice>
        )}

        {on && !removing && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              Authenticator app{since ? `, set up ${new Date(since).toLocaleDateString()}` : ""}.
              {required && " Required for your account."}
            </p>
            {!required && (
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => setRemoving(true)}>
                Turn off
              </Button>
            )}
          </div>
        )}

        {on && removing && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => removeTwoFactor(code), reset);
            }}
          >
            <label className="block text-sm font-medium text-foreground" htmlFor="two-factor-remove-code">
              Enter a code from your authenticator app to turn it off
            </label>
            <Input
              id="two-factor-remove-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="000000"
              className="max-w-40 font-mono tracking-widest"
            />
            <div className="flex gap-2">
              <Button type="submit" size="sm" variant="destructive" busy={pending} busyLabel="Turning off…">
                Turn off
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {!on && !setup && (
          <Button
            size="sm"
            variant="primary"
            busy={starting}
            busyLabel="Starting…"
            disabled={!view.hasPassword}
            title={view.hasPassword ? undefined : "It protects password sign-in. Set a password first."}
            onClick={begin}
          >
            Set up authenticator app
          </Button>
        )}
        {!on && !view.hasPassword && (
          <p className="text-xs text-muted-foreground">
            It protects password sign-in, and you don&apos;t have a password. Your provider&apos;s own security
            protects the way you sign in now.
          </p>
        )}

        {!on && setup && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => confirmTwoFactorSetup(code, password), reset);
            }}
          >
            <ol className="list-decimal space-y-3 pl-5 text-sm text-foreground">
              <li>
                Scan this code with an authenticator app.
                {setup.qrSvg && (
                  <div
                    className="mt-2 w-40 overflow-hidden rounded-md border border-border"
                    role="img"
                    aria-label="QR code to scan with an authenticator app"
                    // Rendered on the server by uqr from the setup link.
                    dangerouslySetInnerHTML={{ __html: setup.qrSvg }}
                  />
                )}
                {setup.manualKey && (
                  <span className="mt-2 block text-xs text-muted-foreground">
                    Or enter this key:{" "}
                    <span className="select-all font-mono text-foreground">{setup.manualKey}</span>
                  </span>
                )}
              </li>
              <li>
                <label htmlFor="two-factor-setup-code">Enter the 6-digit code it shows</label>
                <Input
                  id="two-factor-setup-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="000000"
                  className="mt-1 max-w-40 font-mono tracking-widest"
                />
              </li>
              <li>
                <label htmlFor="two-factor-setup-password">Confirm with your password</label>
                <Input
                  id="two-factor-setup-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 max-w-xs"
                />
              </li>
            </ol>
            <div className="flex gap-2">
              <Button type="submit" size="sm" variant="primary" busy={pending} busyLabel="Turning on…">
                Turn on
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </CardBody>
    </Card>
  );
}
