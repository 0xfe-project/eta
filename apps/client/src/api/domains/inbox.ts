import { mutationOf } from "../eta-query";

export const inboxApi = {
  mutations: {
    answer: mutationOf((trpc) => trpc.inbox.answer),
  },
};
