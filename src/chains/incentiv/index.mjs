// @taifoon/cli/incentiv: the Incentiv library (README.md beside this file). quote · pay (an incentiv-eoa-tx transaction or an
// incentiv-userop operation) · header · prove · list, from the chain table's row; never a key. userOpHashOf hashes the operation once
// the bundler filled its gas fields.
import { ecosystem } from '../index.mjs';

export const incentiv = ecosystem('incentiv');
export { ecosystem };
export { userOpHashOf, nonceKeyOf, deadlineMarker, EOA_SCHEME, USEROP_SCHEME } from '../incentiv.mjs';
export default incentiv;
