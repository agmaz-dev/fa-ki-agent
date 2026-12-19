"use client";

import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Menu } from "@base-ui/react/menu";
import {
  ChevronUp,
  LogOut,
  ServerCog,
  Settings,
  User,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { toast } from "@/components/ui/toast";
import { rememberSignedOut } from "@/lib/auth/signedOut";
import { authClient } from "@/lib/auth/client";
import { useResetAuthState } from "@/lib/queries/auth";
import { getErrorMessage } from "@/lib/errors";
import { motionClasses } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { APP_VERSION } from "@/lib/version";
import { desktopBridge } from "@/lib/desktop";
import { useSidebar } from "@/components/sidebar-context";
import { clearComposerDraftsForUser } from "@/lib/chat/composer-drafts";

export function AccountMenu() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const resetAuthState = useResetAuthState();
  const { data: session, isPending } = authClient.useSession();
  const isAdmin = session?.user.role === "admin";
  const desktop = desktopBridge();
  const localMode = desktop?.localMode === true;
  // Portal the menu into the drawer's Dialog.Popup on mobile so the Dialog's
  // dismiss logic recognizes menu-item taps as "inside" events. On desktop
  // the drawer isn't mounted, ref.current is null, and base-ui falls back to
  // portaling into <body>. See sidebar-context.tsx for the full explanation.
  const { closeMobile, drawerRef } = useSidebar();

  async function logOut() {
    try {
      const { error } = await authClient.signOut();
      if (error) {
        toast.error({
          title: t("app.accountMenu.logOutErrorTitle"),
          description: getErrorMessage(error, t("app.accountMenu.logOutErrorFallback")),
        });
        return;
      }
      if (session?.user.id) clearComposerDraftsForUser(session.user.id);
      resetAuthState();
      rememberSignedOut();
      await navigate({ to: "/login", replace: true });
    } catch (err) {
      toast.error({
        title: t("app.accountMenu.logOutErrorTitle"),
        description: getErrorMessage(err, t("app.accountMenu.logOutErrorFallback")),
      });
    }
  }

  return (
    <Menu.Root>
      <div className="flex min-w-0 items-center">
        <Menu.Trigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="h-auto min-w-0 flex-1 justify-start gap-2 px-2 py-1.5 text-sidebar-foreground hover:bg-sidebar-accent"
            />
          }
        >
          {localMode ? (
            <img src="/faki-logo.png" alt="" className="size-14 shrink-0 rounded-md" />
          ) : isPending || !session ? (
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <User className="size-3.5" />
            </span>
          ) : (
            <ProfileAvatar
              id={session.user.id}
              name={session.user.name}
              image={session.user.image ?? null}
              size="sm"
            />
          )}
          <span className="min-w-0 flex-1 text-left">
            {localMode ? (
              // eslint-disable-next-line i18next/no-literal-string -- product name
              <span className="block truncate text-sm font-medium">FA KI</span>
            ) : isPending || !session ? (
              <span className="block truncate text-sm font-medium text-muted-foreground">
                {t("common.states.loading")}
              </span>
            ) : (
              <span className="block truncate text-sm font-medium">
                {session.user.name}
              </span>
            )}
          </span>
          <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" />
        </Menu.Trigger>
      </div>
      <Menu.Portal container={drawerRef}>
        <Menu.Positioner side="top" align="start" sideOffset={6}>
          <Menu.Popup
            className={cn(
              "z-50 w-56 rounded-lg border bg-popover p-1 text-sm text-popover-foreground shadow-md outline-none",
              motionClasses.popup,
            )}
          >
            {!localMode && (
              <>
                <div className="flex min-w-0 items-center gap-2 px-2 py-2">
                  {isPending || !session ? (
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <User className="size-3.5" />
                    </span>
                  ) : (
                    <ProfileAvatar
                      id={session.user.id}
                      name={session.user.name}
                      image={session.user.image ?? null}
                      size="sm"
                    />
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium leading-tight">
                      {session?.user.name ?? t("common.states.loading")}
                    </span>
                    {session && (
                      <span className="truncate text-xs leading-tight text-muted-foreground">
                        {session.user.email}
                      </span>
                    )}
                  </span>
                </div>
                <Menu.Separator className="mx-1 my-1 h-px bg-border" />
                <Menu.Item
                  render={
                    <Link to="/settings/profile" onClick={closeMobile} />
                  }
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none motion-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                >
                  <UserRound className="size-3.5 shrink-0 text-muted-foreground" />
                  <span>{t("app.accountMenu.profile")}</span>
                </Menu.Item>
              </>
            )}
            <Menu.Item
              render={
                <Link to="/settings/general" onClick={closeMobile} />
              }
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none motion-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <Settings className="size-3.5 shrink-0 text-muted-foreground" />
              <span>{t("app.pages.settings.title")}</span>
            </Menu.Item>
            {isAdmin && (
              <Menu.Item
                render={
                  <Link to="/settings/models" onClick={closeMobile} />
                }
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none motion-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <ServerCog className="size-3.5 shrink-0 text-muted-foreground" />
                <span>{t("app.accountMenu.administration")}</span>
              </Menu.Item>
            )}
            {!localMode && (
              <>
                <Menu.Separator className="mx-1 my-1 h-px bg-border" />
                <Menu.Item
                  onClick={logOut}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none motion-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                >
                  <LogOut className="size-3.5 shrink-0 text-muted-foreground" />
                  <span>{t("app.accountMenu.logOut")}</span>
                </Menu.Item>
              </>
            )}
            <div className="px-2 pt-1.5 pb-1 text-[11px] text-muted-foreground">
              {t("feri.account.version", { version: APP_VERSION })}
            </div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
