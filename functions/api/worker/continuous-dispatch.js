// X-API-Key middleware protects the workflow role.
import {handle} from '../../_lib/continuous_dispatch.js';
export const onRequest=context=>handle(context,'worker');
