import { uuidv7 } from 'uuidv7';

export { uuidv7 };

// Sequelize's concrete model subclasses don't satisfy `typeof Model` due to generic variance.
// Using a structural type that only requires addHook avoids the Sequelize generic maze.
export function addUuidHook(ModelClass: { addHook: Function }): void {
  ModelClass.addHook('beforeCreate', (instance: any) => {
    if (!instance.dataValues.id) {
      instance.dataValues.id = uuidv7();
    }
  });
}
