import { mutationOf } from "../eta-query";

export const skillsApi = {
  mutations: {
    create: mutationOf((trpc) => trpc.skills.create),
    save: mutationOf((trpc) => trpc.skills.save),
    delete: mutationOf((trpc) => trpc.skills.delete),
  },
};
