import { Api } from "grammy";
import { toCloud, toLocal } from "./mode.ts";
import { startServer, type Credentials, type Server } from "./server.ts";

function needed(credentials: Partial<Credentials>): Credentials {
  const { apiId, apiHash } = credentials;
  if (!apiId || !apiHash)
    throw new Error(
      "The local Bot API server needs TELEGRAM_API_ID and TELEGRAM_API_HASH in .env (my.telegram.org → API development tools)",
    );
  return { apiId, apiHash };
}

/**
 * Puts the bot on the Bot API server it should run on. `local`: starts the local server and moves the bot there; it
 * returns the server, which the caller stops when the bot stops. Otherwise brings a bot that ran locally back to the
 * cloud and returns nothing.
 */
export async function connect(
  token: string,
  local: boolean,
  credentials: Partial<Credentials>,
): Promise<Server | undefined> {
  if (!local) {
    await toCloud(async () => {
      const server = await startServer(needed(credentials));
      return {
        api: new Api(token, { apiRoot: server.apiRoot }),
        stop: server.stop,
      };
    });
    return undefined;
  }
  const server = await startServer(needed(credentials));
  try {
    await toLocal(new Api(token));
  } catch (error) {
    server.stop();
    throw error;
  }
  return server;
}
