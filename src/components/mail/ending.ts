/** What ends somebody's login or, while they never signed in, the invite to one. In words. */
export const endingOf = (active: boolean, who: string) =>
  active
    ? {
        label: 'Turn off login',
        title: `Turn off ${who}’s login?`,
        done: 'Login turned off',
        says: `${who} is signed out and can’t sign in any more.`,
      }
    : {
        label: 'Withdraw invite',
        title: `Withdraw ${who}’s invite?`,
        done: 'Invite withdrawn',
        says: 'The link in the email stops working.',
      };
