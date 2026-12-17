import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema } from 'mongoose';

/** One pending reset link. Only the SHA-256 of the token is stored. */
@Schema({ collection: 'password_resets', versionKey: false })
export class PasswordReset extends Document {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  user: any;

  @Prop({ required: true, unique: true, type: String })
  tokenHash: string;

  @Prop({ required: true, type: Date })
  expiresAt: Date;
}

export const PasswordResetSchema = SchemaFactory.createForClass(PasswordReset);
// Mongo removes expired links on its own.
PasswordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
