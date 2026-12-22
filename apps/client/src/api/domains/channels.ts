import { mutationOf } from "../eta-query";

export const channelsApi = {
  mutations: {
    add: mutationOf((trpc) => trpc.channels.add),
    update: mutationOf((trpc) => trpc.channels.update),
    remove: mutationOf((trpc) => trpc.channels.remove),
    setEnabled: mutationOf((trpc) => trpc.channels.setEnabled),
    weixinLoginStart: mutationOf((trpc) => trpc.channels.weixinLoginStart),
  },
};
