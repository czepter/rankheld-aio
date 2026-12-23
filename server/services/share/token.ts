/** Share links use the app's common link token. */
export {
  hashSecretToken as hashShareToken,
  isSecretToken as isShareToken,
  newSecretToken as newShareToken,
} from "#server/services/token";
