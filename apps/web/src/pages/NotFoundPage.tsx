import { EmptyState } from "../components/ui/Feedback";
import { ButtonAnchor } from "../components/ui/Button";
import { MapPinOffIcon, PhoneIcon } from "../components/ui/Icons";
import { Wordmark } from "../components/ui/Wordmark";

/**
 * A calm 404 that is safe for anyone who lands here, including a guardian with a mistyped tracking
 * link. No responder-only call to action; 112 is the one next step if someone may be in danger.
 */
export function NotFoundPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg">
      <header className="flex h-14 items-center px-4 md:px-6">
        <Wordmark />
      </header>
      <main className="flex flex-1 items-center justify-center pb-14">
        <EmptyState
          icon={<MapPinOffIcon size={18} />}
          title="This page doesn't exist"
          body="Check the link you were sent; it may be incomplete. If you think someone is in danger, call 112."
          action={
            <ButtonAnchor href="tel:112" variant="outline">
              <PhoneIcon size={18} />
              Call 112
            </ButtonAnchor>
          }
        />
      </main>
    </div>
  );
}
